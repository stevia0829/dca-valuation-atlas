"use strict";
const $ = id => document.getElementById(id);
const labels = ["低估", "合理偏低", "合理偏高", "高估", "暂无分位"];
const groups = ["A 股核心宽基", "全球市场宽基", "红利策略", "策略与特色指数", "主要行业", "细分行业与主题", "周期行业"];
const columns = ["指数名称", "主指标", "当前值", "历史分位", "估值判断", "ROE", "PE", "PB", "股息率", "场内 ETF", "关联基金", "数据日期"];
const plan = [
  ["SH000300", "A 股宽基", "沪深 300", 20, "兼顾金融、制造和消费"],
  ["SP500", "美股宽基", "标普 500", 20, "关注大型股集中度与汇率"],
  ["NDX", "成长倾向", "纳指 100", 10, "与标普 500 的大盘股重叠"],
  ["SH000932", "消费行业", "中证主要消费", 5, "留意食品饮料集中度和利润率"],
  ["CSIH30269", "分红风格", "红利低波", 5, "分红可能减少，仍有股票风险"],
  ["XAU / USD", "贵金属", "国际黄金", 10, "不产生利息，关注金价与汇率"],
  ["UST 2Y", "短期美债", "美国国债 2 年", 15, "期限较短，关注再投资利率"],
  ["UST 10Y", "中长期美债", "美国国债 10 年", 15, "利率上行时债券价格可能下跌"]
];
const assetType = code => code === "XAU / USD" ? "黄金" : code.startsWith("UST ") ? "美债" : "股票";
const weights = new Map();
for (const [code,,,weight] of plan) {
  const type = assetType(code);
  weights.set(type, (weights.get(type) || 0) + weight);
}
let view = "valuation";
let activeRow;
const text = value => String(value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const number = (value, digits = 2, unit = "") => Number.isFinite(value) ? value.toFixed(digits) + unit : "—";
const percent = value => number(value, 1, "%");
const ratio = value => number(value, 2, "%");
const signed = value => (value > 0 ? "+" : "") + ratio(value);
const stressPE = (pe, drop) => pe > 0 && drop < 100 ? pe / (1 - drop / 100) : null;
const detailLink = (r, name = r.name) => '<button type="button" class="name inspect" data-code="' +
  text(r.code) + '" aria-haspopup="dialog">' + text(name) + '</button>';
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
  const name = detailLink(r) + '<span class="minor">' + text(r.code) + '</span>';
  if (view === "earnings") {
    const h = r.history || {};
    return cells([name, '<span class="band b' + index + '">' + labels[index] + '</span>',
      '<b>' + ratio(r.roe) + '</b>', ratio(h.roe5), signed(h.growth1), signed(h.growth3), signed(h.growth5),
      number(r.pe), number(r.normalPe), '<b>' + number(stressPE(r.pe, Number($("stress").value))) + '</b>',
      text(h.month || "—")]);
  }
  return cells([
    name,
    '<span class="badge ' + (r.metric === "PB" ? "pb" : "") + '">' + text(r.metric) + '</span>',
    '<b class="measure">' + number(main) + (main == null ? "" : "<small>倍</small>") + '</b>',
    gauge(r.rank), '<span class="band b' + index + '">' + labels[index] + '</span>',
    '<b>' + ratio(r.roe) + '</b>',
    number(r.pe) + '<small class="subrank">' + percent(r.peRank) + '</small>',
    number(r.pb) + '<small class="subrank">' + percent(r.pbRank) + '</small>',
    number(r.dy, 2, "%"), product(r.etf, "etf"), product(r.fund, "fund"), text(r.date)
  ]);
}
function renderEquities(rows) {
  const query = $("search").value.trim().toLowerCase().replaceAll(" ", "");
  const range = $("filter").value;
  const selected = rows.filter(r =>
    [r.name, r.code, r.group, r.fund, r.etf, r.code === "HKHSTECH" && "恒科", r.code === "NDX" && "纳斯达克100",
      plan.find(([code]) => code === r.code)?.[2]].some(value => value && value.toLowerCase().replaceAll(" ", "").includes(query)) &&
    (range === "" || band(r.rank) === Number(range))
  );
  const earnings = view === "earnings";
  const headers = earnings ? ["指数名称", "估值判断", "当前 ROE", "5 年平均 ROE", "1 年盈利变化", "3 年年化", "5 年年化", "当前 PE", "正常化 PE", "压力 PE（−" + Number($("stress").value) + "%）", "历史截至"] : columns;
  $("match").textContent = "显示 " + selected.length + " / " + rows.length + " 个指数 · " +
    (earnings ? "盈利年化为点位与 PE 推算值，压力 PE 假设价格不变" : "组内按估值分位升序，点指数名称看盈利与压力测试");
  const sections = groups.map((group, index) => {
    const members = selected.filter(r => r.group === group).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    if (!members.length) return "";
    return '<section class="panel"><div class="heading"><h2>' + "一二三四五六七"[index] + "、" + group +
      '</h2><span>' + members.length + ' 个指数</span></div><div class="scroll"><table aria-label="' + group +
      '"><thead><tr>' + headers.map(c => "<th>" + c + "</th>").join("") + '</tr></thead><tbody>' +
      members.map(equityRow).join("") + '</tbody></table></div></section>';
  });
  $("tables").innerHTML = selected.length ? sections.join("") : '<p class="empty">没有符合条件的指数，请调整搜索词或估值区间。</p>';
}
function renderPlan(data) {
  const step = $("mode").value === "step";
  const budget = $("budget").valueAsNumber;
  const valid = Number.isFinite(budget) && $("budget").validity.valid;
  const amount = weight => valid ? "¥" + (budget * weight / 100).toLocaleString("zh-CN", {maximumFractionDigits:2}) : "—";
  $("core").classList.toggle("regular", !step);
  $("moneyLabel").textContent = step ? "计划总额" : "每月总额";
  $("amountHead").textContent = step ? "总预算" : "每月金额";
  $("planDescription").textContent = !valid ? "请输入 0.01 元至 10 亿元的预算，最多保留两位小数。" : step ?
    "每个股票指数的预算分 10 份。首笔后，相对上次成交价每跌 4% 复核一次盈利和估值。若每次都投入一份，累计下跌约 30.75% 时预算就会用完。分批无法对冲盈利持续下滑，黄金和美债按占比另行安排。" :
    "每月按示例比例分配新增资金。持仓偏离目标时，可以优先补足占比偏低的资产。";
  $("allocation").innerHTML = Array.from(weights, ([label, weight]) =>
    '<div style="flex-grow:' + weight + '"><b>' + label + " " + weight + '%</b><span>' + amount(weight) + '</span></div>').join("");
  $("planRows").innerHTML = plan.map(([code, direction, name, weight, note]) => {
    const stock = assetType(code) === "股票";
    const eq = data.equities.find(r => r.code === code);
    const row = eq || data.macro.find(r => r.code === code);
    const reading = !row ? "—" : eq ? eq.metric + " " + number(eq.metric === "PB" ? eq.pb : eq.pe) :
      row.monthly ? "$" + number(row.value, 2) + " / 盎司" : "收益率 " + ratio(row.value);
    const title = eq ? detailLink(eq,name) : row && !eq ? '<a class="name" href="#macro">' + name + '</a>' : text(name);
    const rank = eq ? '<span class="band b' + band(eq.rank) + '">' + percent(eq.rank) + '</span>' : percent(row?.rank);
    const values = [
      title + '<span class="minor">' + direction + (eq?.etf ? " · " + product(eq.etf,"etf") : "") + "</span>",
      reading + '<span class="minor">' + text(row?.date || "—") + "</span>", rank,
      ratio(eq?.roe), signed(eq?.history?.growth3), weight + "%", "<b>" + amount(weight) + "</b>",
      stock ? amount(weight/10) : "—", text(note)
    ];
    const captions = ["", "指标", "历史分位", "ROE", "3 年盈利年化", "占比", step ? "总预算" : "每月", "每份", ""];
    return '<tr class="' + (stock ? 'stock' : 'other') + '">' + values.map((v,i) =>
      '<td data-caption="' + captions[i] + '">' + v + '</td>').join("") + '</tr>';
  }).join("");
}
function calcScenario() {
  const r = activeRow;
  const [p,e,b] = ["price","profit","book"].map(id => Number($(id).value));
  [p,e,b].forEach((v,i) => { $("change" + "PEB"[i]).textContent = (v>0?"+":"") + v + "%"; });
  const pe = r.pe > 0 && e > -100 ? r.pe * (100+p)/(100+e) : null;
  const pb = r.pb > 0 ? r.pb * (100+p)/(100+b) : null;
  $("outcomes").innerHTML = "<div>PE　" + number(r.pe) + " → <b>" + (e === -100 ? "不适用" : number(pe)) +
    "</b></div><div>PB　" + number(r.pb) + " → <b>" + number(pb) + "</b></div>";
  const notes = [];
  if (e === -100) notes.push("盈利降至零，PE 不适用。");
  else if (pe && p < 0 && e < p) notes.push("盈利跌幅大于价格跌幅，PE 反而上升。");
  if (pb && p < 0 && b < p) notes.push("净资产跌幅大于价格跌幅，PB 反而上升。");
  $("explain").textContent = notes.join("") || "盈利影响 PE，净资产影响 PB。可以分别调整两者的变化幅度。";
}
function historicComparison(r) {
  const bases = r.history?.bases || [];
  const title = "<h3>换用往年业绩，估值会是多少？</h3>";
  if (!r.close || !bases.length) {
    $("historic").innerHTML = title + "<p>缺少估值日收盘点位或可匹配的历史样本，暂不重算。</p>";
    return;
  }
  const columns = [["当期", r.date, r.pe, r.pb], ...bases.map(s => [
    s.years + " 年前", s.date, s.earnings > 0 ? r.close / s.earnings : null,
    s.book > 0 ? r.close / s.book : null
  ])];
  $("historic").innerHTML = title + "<p>固定 " + text(r.date) + " 收盘点位 " + number(r.close) +
    "，只替换每份盈利和净资产。</p>" +
    '<table aria-label="固定收盘点位重算估值"><thead><tr><th>取样</th><th>估值取样日</th><th>PE</th><th>PB</th></tr></thead><tbody>' +
    columns.map(([label, date, pe, pb]) => cells([text(label),text(date),number(pe),number(pb)])).join("") +
    "</tbody></table>";
}
function inspect(r) {
  activeRow = r;
  const h = r.history || {};
  $("detailTitle").textContent = r.name + " · 盈利与压力";
  $("detailMeta").textContent = r.code + "　估值 " + r.date + "　历史样本 " + (h.month || "暂无");
  $("detailBody").innerHTML = [
    ["当前 ROE",ratio(r.roe)], ["5 年平均 ROE",ratio(h.roe5)], ["正常化 PE",number(r.normalPe)],
    ["1 年盈利变化", signed(h.growth1)], ["3 年盈利年化",signed(h.growth3)], ["5 年盈利年化",signed(h.growth5)]
  ].map(([k,v])=>'<div><span>'+k+'</span><strong>'+v+'</strong></div>').join("");
  historicComparison(r);
  $("price").value = "0";
  $("profit").value = "-" + $("stress").value;
  $("book").value = "0";
  calcScenario();
  const source = r.code.startsWith("CSI") ? "中证指数" : "腾讯行情";
  const message = h.flat ? "历史 ROE 缺少有效变化，暂不计算正常化 PE。" :
    h.months < 60 ? "五年中仅有 " + h.months + " 个月的有效 ROE，暂不计算均值。" : "";
  $("provenance").innerHTML = "<p>" + text(message) + (r.roeSource ? " 当前 ROE 取自" + text(r.roeSource) : " 当前 ROE 暂缺") +
    "。正常化 PE 按当前 PB 和五年平均 ROE 估算。</p><p>" +
    (h.bases?.length ? text(source + "同日收盘点位除以 PE 或 PB，估算每份盈利或净资产。" +
      (h.end ? "盈利变化截至 " + h.end + "。" : "") + "换股和权重调整会影响结果。") :
      "缺少可匹配的历史点位，暂不展示盈利变化。") +
    '</p><a target="_blank" rel="noopener noreferrer" href="https://www.gjdrb.com/tool/guzhi/' + encodeURIComponent(r.code) + '">查看历史估值来源 ↗</a>';
  $("detail").showModal();
  $("detail").scrollTop = 0;
}
function render(data) {
  const rows = data.equities;
  const example = rows.find(r => r.code === "HKHSTECH");
  if (example) $("example").innerHTML = detailLink(example, "以恒生科技为例");
  renderPlan(data);
  $("budget").addEventListener("input",()=>renderPlan(data));
  $("mode").addEventListener("change",()=>renderPlan(data));
  for (const key of ["valuation","earnings"]) {
    const switchTo = () => {
      view = key;
      for (const k of ["valuation","earnings"]) $(k).setAttribute("aria-pressed",String(k === view));
      $("stress").hidden = view !== "earnings";
      renderEquities(rows);
    };
    $(key).addEventListener("click",switchTo);
    $(key === "valuation" ? "toValuation" : "toEarnings").addEventListener("click",switchTo);
  }
  $("stress").addEventListener("change",()=>renderEquities(rows));
  document.addEventListener("click",event=>{
    const button = event.target.closest(".inspect");
    if (button) inspect(rows.find(r => r.code === button.dataset.code));
  });
  for (const key of ["price","profit","book"]) $(key).addEventListener("input",calcScenario);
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
  const code = new URLSearchParams(location.search).get("index");
  const selected = rows.find(r => r.code === code);
  if (selected) inspect(selected);
}
if (window.ATLAS?.equities?.length) render(window.ATLAS);
else $("tables").textContent = "缺少数据快照，请运行 python3 refresh.py 后重新打开。";
