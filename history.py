"""指数盈利的月度估算。估值和点位必须同日，缺少样本时保留空值。"""
import calendar
import json
import math
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from urllib.request import Request, urlopen

ZONE = timezone(timedelta(hours=8))
CHART = "https://www.gjdrb.com/tool/guzhi/"
KLINE = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="
CSI = "https://www.csindex.com.cn/csindex-home/perf/index-perf?"
PUBLISHED = "https://stevia0829.github.io/dca-valuation-atlas/snapshot.json"
TICKERS = {"NDX": "us.NDX", "SP500": "us.INX", "HKHSI": "hkHSI",
           "HKHSTECH": "hkHSTECH", "HKHSCEI": "hkHSCEI"}
PERIODS = (0, 1, 3, 5)
SOURCE_ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError, IndexError, OverflowError, AttributeError)


def positive(n):
    return type(n) in (float, int) and math.isfinite(n) and n > 0


def previous_month(day):
    return (date.fromisoformat(day).replace(day=1) - timedelta(days=1)).replace(day=1)


def observations(html):
    # 只读公开图表中内嵌的 JSON，绝不执行页面脚本。
    marker = re.search(r"\bvar\s+S\s*=\s*(?=\{)", html)
    if not marker:
        raise ValueError("缺少估值走势图")
    chart, _ = json.JSONDecoder().raw_decode(html[marker.end():])
    def unpack(series):
        return {datetime.fromtimestamp(ts, ZONE).date(): value for ts, value in series}
    pe, pb = unpack(chart["pe"]), unpack(chart["pb"])
    return {d: (pe.get(d), pb.get(d)) for d in pe.keys() | pb.keys()}


def ticker(code):
    if re.fullmatch(r"S[HZ]\d{6}", code):
        return code.lower()
    return TICKERS.get(code)


def price_source(code):
    if ticker(code):
        return "腾讯行情"
    if re.fullmatch(r"CSI(H\d{5}|\d{6})", code) and code != "CSI716567":
        return "中证指数"
    return None


def price_range(code, start, last, read):
    prices = {}
    if price_source(code) == "中证指数":
        symbol = code[3:]
        data = json.loads(read(CSI + f"indexCode={symbol}&startDate={start:%Y%m%d}&endDate={last:%Y%m%d}"))
        for item in data["data"]:
            if item["indexCode"] == symbol and positive(item["close"]):
                prices[datetime.strptime(item["tradeDate"], "%Y%m%d").date()] = item["close"]
    elif ticker(code):
        symbol = ticker(code)
        count = (last - start).days + 1
        raw = read(KLINE + f"{symbol},day,{start},{last},{count},")
        for values in json.loads(raw)["data"][symbol]["day"]:
            price = float(values[2])
            if positive(price):
                prices[date.fromisoformat(values[0])] = price
    return prices


def closing_prices(code, end, read):
    prices = {}
    retry = False
    if price_source(code):
        for n in PERIODS:
            start = end.replace(year=end.year - n)
            last = start.replace(day=calendar.monthrange(start.year, start.month)[1])
            try:
                prices.update(price_range(code, start, last, read))
            except SOURCE_ERRORS as exc:
                print(f"{code} {start:%Y-%m} 历史点位缺失：{exc}")
                retry = True
    return prices, retry


def calculate(series, prices, end):
    # 每个已结束月份的最后一条周频观察。五年中任一个月缺值或无正 PE，就不平均。
    monthly = {}
    matched = {}
    for day in sorted(series):
        month = day.replace(day=1)
        if month > end or month < end.replace(year=end.year - 5):
            continue
        pe, pb = series[day]
        monthly[month] = pb / pe * 100 if positive(pe) and positive(pb) else None
        if positive(prices.get(day)):
            # PE 不可用时，仍可能有可比的每份净资产。
            matched[month] = (day, prices[day] / pe if positive(pe) else None,
                              prices[day] / pb if positive(pb) else None)
    values = [v for m, v in monthly.items() if m > end.replace(year=end.year - 5) and positive(v)]
    # 个别指数的历史 PB 与 PE 始终等比例，不能据此估计周期均值。
    flat = len(values) == 60 and len({round(x, 2) for x in values}) == 1
    result = {"month": end.isoformat()[:7], "months": len(values),
              "roe5": round(sum(values) / 60, 5) if len(values) == 60 and not flat else None}
    if flat:
        result["flat"] = True
    result["bases"] = []
    day, eps, _ = matched.get(end, (None, None, None))
    if eps:
        result["end"] = day.isoformat()
    for n in PERIODS[1:]:
        old = matched.get(end.replace(year=end.year - n))
        if not old:
            continue
        start, base, book = old
        result["bases"].append({"years": n, "date": start.isoformat(), "earnings": base, "book": book})
        if eps and base:
            # 同月份的两个观察日可能相差几天，用实际间隔折年。
            rate = (eps / base) ** (365.2425 / (day - start).days) - 1
            result[f"growth{n}"] = round(100 * rate, 5)
    return result


def download(url):
    time.sleep(0.4)
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=10) as response:
        return response.read().decode("utf-8-sig")


def supplement(rows, target, read=download):
    """月内复用历史快照，外围服务不可用时不影响每日估值更新。"""
    cached = {}
    closes = {}
    if target.is_file():
        data = target.read_text(encoding="utf-8").strip().removeprefix("window.ATLAS = ").removesuffix(";")
        try:
            for row in json.loads(data)["equities"]:
                if row.get("history"):
                    cached[row["code"]] = row["history"]
                if positive(row.get("close")):
                    closes[row["code"], row["date"]] = row["close"]
        except (ValueError, KeyError, TypeError, AttributeError):
            pass
    # 定时任务每次检出同一份仓库，优先复用上次发布的完整月份。
    if os.getenv("GITHUB_ACTIONS") and any(
            cached.get(r["code"], {}).get("month") != str(previous_month(r["date"]))[:7] for r in rows):
        try:
            for row in json.loads(read(PUBLISHED))["equities"]:
                hist = row.get("history")
                if hist and hist["month"] > cached.get(row["code"], {}).get("month", ""):
                    cached[row["code"]] = hist
        except SOURCE_ERRORS:
            print("未读取到已发布的月度快照")

    deadline = time.monotonic() + 240
    def monthly_history(row):
        code, end = row["code"], previous_month(row["date"])
        month = str(end)[:7]
        prev = cached.get(code, {})
        if prev.get("month") == month and "bases" in prev and not prev.get("retry"):
            return prev
        if not re.fullmatch(r"[A-Z0-9]+", code) or time.monotonic() >= deadline:
            return None
        try:
            series = observations(read(CHART + code))
            if not any(d.replace(day=1) == end for d in series):
                raise ValueError("未覆盖最近完整月")
        except SOURCE_ERRORS as exc:
            print(f"{code} 历史估值缺失：{exc}")
            return prev if prev.get("month") == month else None
        prices, retry = closing_prices(code, end, read)
        result = calculate(series, prices, end)
        if retry:
            result["retry"] = True
        return result

    def update(row):
        code = row["code"]
        try:
            hist = monthly_history(row)
        except SOURCE_ERRORS as exc:
            print(f"{code} 历史指标不可用：{exc}")
            hist = None
        close = closes.get((code, row["date"]))
        if not close and hist and hist.get("bases") and time.monotonic() < deadline:
            day = date.fromisoformat(row["date"])
            try:
                # 不能用盘中价或其他交易日的价格替代估值日收盘价。
                close = price_range(code, day, day, read).get(day)
            except SOURCE_ERRORS as exc:
                print(f"{code} 估值日收盘点位缺失：{exc}")
        return hist, close

    with ThreadPoolExecutor(max_workers=3) as pool:
        for row, (hist, close) in zip(rows, pool.map(update, rows)):
            row["history"] = hist
            row["close"] = close
            avg = hist.get("roe5") if hist else None
            row["normalPe"] = round(row["pb"] * 100 / avg, 4) if positive(avg) and positive(row["pb"]) else None
    print("五年 ROE 均值", sum(r["normalPe"] is not None for r in rows),
          "五年盈利增速", sum((r["history"] or {}).get("growth5") is not None for r in rows))
