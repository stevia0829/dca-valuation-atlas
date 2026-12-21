"""刷新可离线阅读的定投观察表。仅依赖 Python 标准库。"""
import calendar
import csv
import json
import math
import re
import tempfile
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from history import supplement

ROOT = Path(__file__).resolve().parent
EQUITY = "https://danjuanfunds.com/djapi/index_eva/dj"
GOLD = "https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv"
ZONE = timezone(timedelta(hours=8))
GLOBAL = set("HSFML25 HKHSCEI SP500 NDX HKHSI CSI716567 SPHCMSHP GDAXI 935600".split())
DIVIDEND = set("CSIH30094 CSI931157 SH000922 CSIH30269 SH000015 CSI930740 SZ399324 CSPSADRP".split())
CYCLICAL = set("SZ399393 SZ399975 SZ399986 SZ399998 SZ399967 SH000827".split())
THEME = set("CSI931079 SZ399610 CSI931087 SZ399971 CSI930652 SZ399417 SZ399812".split())
# 场内示例来自公开基金资料，以基金代码作检索入口。
ETFS = dict(pair.split("=") for pair in (
    "SH000300=510300 SH000905=510500 SH000852=512100 SH000016=510050 "
    "SH000688=588000 SZ399006=159915 SZ399330=159901 SZ399001=159943 "
    "SH000903=512910 SP500=513500 NDX=159941 HKHSI=513600 HKHSCEI=510900 "
    "GDAXI=513030 HKHSTECH=513180 CSIH30533=513050 SZ399989=512170 "
    "SH000991=159938 SH000932=159928 SH000978=515950 CSI931079=515050 "
    "SZ399971=512980 SH000827=512580 SZ399986=512800 SZ399998=515220 "
    "SH000922=515080 SH000015=510880 CSIH30269=512890 SZ399324=159905 "
    "SZ399975=512880 SH000925=512750"
).split())


def fetch(url):
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30) as res:
                return res.read().decode("utf-8-sig")
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def numeric(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def group_for(code, kind):
    if code in GLOBAL:
        return "全球市场宽基"
    if code in DIVIDEND:
        return "红利策略"
    if kind == "1":
        return "A 股核心宽基"
    if kind == "2":
        return "策略与特色指数"
    if code in CYCLICAL:
        return "周期行业"
    return "细分行业与主题" if code in THEME else "主要行业"


def valuation(raw, metric):
    value = numeric(raw.get(metric))
    fraction = numeric(raw.get(metric + "_percentile"))
    if value is None or value <= 0:
        return None, None
    rank = fraction * 100 if fraction is not None and 0 <= fraction <= 1 else None
    return value, round(rank, 6) if rank is not None else None


def profitability(raw, pe, pb):
    roe = numeric(raw.get("roe"))
    if roe is not None and roe != 0:
        return round(100 * roe, 5), "雪球基金"
    if pe and pb:
        return round(100 * pb / pe, 5), "PB / PE 估算"
    return None, None


def equity_rows():
    rows = []
    seen = set()
    page = 1
    while True:
        payload = json.loads(fetch(EQUITY if page == 1 else f"{EQUITY}?page={page}"))
        if payload.get("result_code") != 0:
            raise ValueError("指数接口异常")
        data = payload["data"]
        for raw in data["items"]:
            code = raw["index_code"]
            if code in seen:
                raise ValueError("指数接口返回重复代码")
            seen.add(code)
            pe, pe_rank = valuation(raw, "pe")
            pb, pb_rank = valuation(raw, "pb")
            roe, roe_source = profitability(raw, pe, pb)
            metric = "PB" if raw["pb_flag"] else "PE"
            match = re.fullmatch(r"https://danjuanfunds\.com/funding/(\d{6})(?:\?.*)?", raw.get("url") or "")
            dy = numeric(raw.get("yeild"))
            rows.append(dict(code=code, name=raw["name"], group=group_for(code, str(raw["ttype"])),
                             metric=metric, rank=pb_rank if metric == "PB" else pe_rank,
                             pe=pe, pb=pb, peRank=pe_rank, pbRank=pb_rank,
                             roe=roe, roeSource=roe_source,
                             dy=dy * 100 if dy is not None and dy >= 0 else None,
                             date=datetime.fromtimestamp(raw["ts"] / 1000, ZONE).date().isoformat(),
                             etf=ETFS.get(code), fund=match[1] if match else None))
        if page == data["total_pages"]:
            break
        if page > data["total_pages"] or not data["items"]:
            raise ValueError("指数分页异常")
        page += 1
    if not rows or len(rows) != data["total_items"] or not any(r["rank"] is not None for r in rows):
        raise ValueError("指数估值数据不完整")
    return rows


def treasury_rows():
    today = datetime.now(ZONE).date()
    series = {year: {} for year in (2, 10, 30)}
    base = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value="
    with ThreadPoolExecutor(max_workers=4) as pool:
        urls = (base + str(y) for y in range(today.year - 10, today.year + 1))
        for doc in pool.map(fetch, urls):
            for record in ET.fromstring(doc).findall(".//{*}properties"):
                day = date.fromisoformat(record.findtext("{*}NEW_DATE")[:10])
                for year, points in series.items():
                    value = numeric(record.findtext(f"{{*}}BC_{year}YEAR"))
                    if day <= today and value is not None:
                        points[day] = value
    return [history_row(f"UST {year}Y", f"美国 {year} 年期国债", points) for year, points in series.items()]


def gold_row():
    points = {}
    today = datetime.now(ZONE).date()
    for row in csv.DictReader(fetch(GOLD).splitlines()):
        day = date.fromisoformat(row["Date"] + "-01")
        value = numeric(row["Price"])
        if day <= today and value is not None and value > 0:
            points[day] = value
    return history_row("XAU / USD", "国际黄金", points, monthly=True)


def history_row(series, name, points, monthly=False):
    latest = max(points)
    start = date(latest.year - 10, latest.month, min(latest.day, calendar.monthrange(latest.year - 10, latest.month)[1]))
    window = {day: value for day, value in points.items() if day > start}
    current = points[latest]
    # 十年窗口内至少覆盖九年且有足够观测才展示分位；同值取中秩。
    rank = None
    if len(window) >= (108 if monthly else 2200) and (latest - min(window)).days >= 3285:
        below = sum(value < current for value in window.values())
        ties = sum(value == current for value in window.values())
        rank = round(100 * (below + ties / 2) / len(window), 6)
    return dict(code=series, name=name, value=current, rank=rank, date=latest.isoformat()[:7] if monthly else latest.isoformat(),
                start=min(window).isoformat(), count=len(window), monthly=monthly)


def build():
    with ThreadPoolExecutor(max_workers=3) as pool:
        equities = pool.submit(equity_rows)
        rates = pool.submit(treasury_rows)
        gold = pool.submit(gold_row)
        return {"equities": equities.result(), "macro": rates.result() + [gold.result()]}


def main():
    snapshot = build()
    target = ROOT / "site" / "snapshot.js"
    supplement(snapshot["equities"], target)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, suffix=".tmp", delete=False) as out:
        out.write("window.ATLAS = " + json.dumps(snapshot, ensure_ascii=False, allow_nan=False, indent=2) + ";\n")
    Path(out.name).chmod(0o644)
    Path(out.name).replace(target)
    print(f"已刷新 {len(snapshot['equities'])} 个指数和 {len(snapshot['macro'])} 项跨资产观察指标")


if __name__ == "__main__":
    main()
