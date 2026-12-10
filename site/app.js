"use strict";
const $ = id => document.getElementById(id);
const labels = ["低估", "合理偏低", "合理偏高", "高估", "暂无分位"];
const groups = ["A 股核心宽基", "全球市场宽基", "红利策略", "策略与特色指数", "主要行业", "细分行业与主题", "周期行业"];
const columns = ["指数名称", "主指标", "当前值", "历史分位", "估值判断", "PE", "PB", "股息率", "场内 ETF", "关联基金", "数据日期"];
const text = value => String(value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const number = (value, digits = 2, unit = "") => Number.isFinite(value) ? value.toFixed(digits) + unit : "—";
const percent = value => number(value, 1, "%");
function band(value) {
  if (!Number.isFinite(value)) return 4;
  if (value < 20) return 0;
  if (value < 50) return 1;
  return value < 80 ? 2 : 3;
}
function gauge(value) {
  if (!Number.isFinite(value)) return "—";
  return '<div class="range"><div class="track" aria-hidden="true"><i style="left:' + value + '%"></i></div><b>' + percent(value) + '</b></div>';
}
function product(code, kind) {
  if (!code || !/^\d{6}$/.test(code)) return "—";
  const href = kind === "etf" ? "https://fund.eastmoney.com/" + code + ".html" : "https://danjuanfunds.com/funding/" + code;
  return '<a class="fund" href="' + href + '" target="_blank" rel="noopener noreferrer">' + code + '</a>';
}
function cells(values) {
  return "<tr>" + values.map(value => "<td>" + value + "</td>").join("") + "</tr>";
}
function equityRow(r) {
  const index = band(r.rank);
  const main = r.metric === "PB" ? r.pb : r.pe;
  return cells([
    '<b class="name">' + text(r.name) + '</b><span class="minor">' + text(r.code) + '</span>',
    '<span class="badge ' + (r.metric === "PB" ? "pb" : "") + '">' + text(r.metric) + '</span>',
    '<b class="measure">' + number(main) + (main == null ? "" : "<small>倍</small>") + '</b>',
    gauge(r.rank), '<span class="band b' + index + '">' + labels[index] + '</span>',
    number(r.pe) + '<small class="subrank">' + percent(r.peRank) + '</small>',
    number(r.pb) + '<small class="subrank">' + percent(r.pbRank) + '</small>',
    number(r.dy, 2, "%"), product(r.etf, "etf"), product(r.fund, "fund"), text(r.date)
  ]);
}
function renderEquities(rows) {
  const query = $("search").value.trim().toLowerCase();
  const range = $("filter").value;
  const selected = rows.filter(r =>
    [r.name, r.code, r.group, r.fund, r.etf].some(value => value && value.toLowerCase().includes(query)) &&
    (range === "" || band(r.rank) === Number(range))
  );
  $("match").textContent = "显示 " + selected.length + " / " + rows.length + " 个指数 · 组内按估值分位升序";
  const sections = groups.map((group, index) => {
    const members = selected.filter(r => r.group === group).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    if (!members.length) return "";
    return '<section class="panel"><div class="heading"><h2>' + "一二三四五六七"[index] + "、" + group +
      '</h2><span>' + members.length + ' 个指数</span></div><div class="scroll"><table aria-label="' + group +
      '"><thead><tr>' + columns.map(c => "<th>" + c + "</th>").join("") + '</tr></thead><tbody>' +
      members.map(equityRow).join("") + '</tbody></table></div></section>';
  });
  $("tables").innerHTML = selected.length ? sections.join("") : '<p class="empty">没有符合条件的指数，请调整搜索词或估值区间。</p>';
}
function render(data) {
  const rows = data.equities;
  const counts = labels.map((_, index) => rows.filter(r => band(r.rank) === index).length);
  const valid = rows.length - counts[4];
  const asof = rows.map(r => r.date).sort().pop();
  $("asof").textContent = asof.replaceAll("-", ".");
  $("total").textContent = "共 " + rows.length + " 个指数" + (counts[4] ? " · 缺分位 " + counts[4] : "");
  $("segments").innerHTML = counts.slice(0, 4).map((n, i) => n ? '<i style="width:' + n / valid * 100 + '%;background:var(--c' + i + ')">' + n + '</i>' : "").join("");
  $("legend").innerHTML = counts.slice(0, 4).map((n, i) => '<span><i style="background:var(--c' + i + ')"></i>' + labels[i] + " " + n + '</span>').join("");
  $("benchmark").textContent = percent(rows.find(r => r.code === "SH000300")?.rank);
  renderEquities(rows);
  $("search").addEventListener("input", () => renderEquities(rows));
  $("filter").addEventListener("change", () => renderEquities(rows));
  $("macrobody").innerHTML = data.macro.map(r => {
    const source = r.monthly ? '<a href="https://github.com/datasets/gold-prices">世界银行 · 月度</a>' :
      '<a href="https://home.treasury.gov/resource-center/data-chart-center/interest-rates">美国财政部 · 日度</a>';
    return cells(['<b class="name">' + text(r.name) + '</b><span class="minor">' + text(r.code) + '</span>',
      r.monthly ? "美元 / 金衡盎司" : "固定期限收益率", '<b class="measure">' + number(r.value, 2, r.monthly ? "" : "%") + '</b>',
      gauge(r.rank) + '<small class="minor">' + text(r.start) + ' 起 · ' + r.count + ' 期</small>', text(r.date), source]);
  }).join("");
}
if (window.ATLAS?.equities?.length) render(window.ATLAS);
else $("tables").textContent = "缺少数据快照，请运行 python3 refresh.py 后重新打开。";
