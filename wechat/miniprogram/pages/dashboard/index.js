const bundled = require("../../snapshot");
const env = require("../../config");
const labels = ["低估", "合理偏低", "合理偏高", "高估", "暂无分位"];
const groups = ["A 股核心宽基", "全球市场宽基", "红利策略", "策略与特色指数", "主要行业", "细分行业与主题", "周期行业"];
const cacheKey = "atlas-snapshot-v1";
const display = (n, unit = "") => Number.isFinite(n) ? n.toFixed(2) + unit : "—";
function level(rank) {
  if (!Number.isFinite(rank)) return 4;
  if (rank < 20) return 0;
  if (rank < 50) return 1;
  return rank < 80 ? 2 : 3;
}
function usable(snapshot) {
  return Array.isArray(snapshot && snapshot.equities) && snapshot.equities.length > 0 &&
    snapshot.equities.every(r => r && typeof r.code === "string" && typeof r.date === "string") &&
    Array.isArray(snapshot.macro) && snapshot.macro.every(r => r && typeof r.code === "string");
}
Page({
  data: {tab:"low", query:"", expanded:"", sections:[], macro:[], counts:[], shown:0, asof:"", source:""},
  onLoad() {
    let cached;
    try { cached = wx.getStorageSync(cacheKey); } catch {}
    if (cached && usable(cached.snapshot)) {
      this.lastFetch = cached.time;
      this.use(cached.snapshot, "上次保存");
    } else this.use(bundled, "内置快照");
  },
  onShow() {
    if (env && (!this.lastFetch || Date.now() - this.lastFetch > 15 * 60 * 1000)) this.refresh();
  },
  onPullDownRefresh() { this.refresh().finally(() => wx.stopPullDownRefresh()); },
  async refresh() {
    if (!env || !wx.cloud) {
      wx.showToast({title:"预览模式使用内置或已保存的数据", icon:"none"});
      return;
    }
    if (this.pending) return this.pending;
    this.pending = this.fetchLatest();
    try { await this.pending; } finally { this.pending = null; }
  },
  async fetchLatest() {
    try {
      const {result} = await wx.cloud.callFunction({name:"getAtlas"});
      if (!usable(result)) throw new Error("快照无效");
      this.lastFetch = Date.now();
      this.use(result, "在线快照");
      try { wx.setStorageSync(cacheKey, {snapshot:result, time:this.lastFetch}); } catch {}
    } catch { this.setData({source:"刷新失败 · 显示已载入快照"}); }
  },
  use(snapshot, source) {
    this.snapshot = snapshot;
    const counts = labels.map((label, i) => ({label, count:snapshot.equities.filter(r => level(r.rank) === i).length}));
    const macro = snapshot.macro.map(r => Object.assign({}, r, {
      reading:display(r.value, r.monthly ? " 美元/盎司" : "%"),
      percentile:Number.isFinite(r.rank) ? r.rank.toFixed(1) + "%" : "—"
    }));
    this.setData({counts, macro, source, asof:snapshot.equities.map(r => r.date).sort().pop()});
    this.filterRows();
  },
  selectTab(e) { this.setData({tab:e.currentTarget.dataset.tab, expanded:""}); this.filterRows(); },
  search(e) { this.setData({query:e.detail.value, expanded:""}); this.filterRows(); },
  toggle(e) {
    const code = e.currentTarget.dataset.code;
    this.setData({expanded:this.data.expanded === code ? "" : code});
  },
  filterRows() {
    const q = this.data.query.trim().toLowerCase();
    const rows = this.snapshot.equities.filter(r =>
      (this.data.tab !== "low" || level(r.rank) === 0) &&
      [r.name,r.code,r.group,r.fund,r.etf].some(v => v && v.toLowerCase().includes(q)));
    const sections = groups.map(name => {
      const items = rows.filter(r => r.group === name)
        .sort((a,b) => (a.rank == null ? Infinity : a.rank) - (b.rank == null ? Infinity : b.rank))
        .map(r => Object.assign({}, r, {
          band:level(r.rank), label:labels[level(r.rank)],
          percentile:Number.isFinite(r.rank) ? r.rank.toFixed(1) + "%" : "—",
          reading:display(r.metric === "PB" ? r.pb : r.pe),
          peText:display(r.pe), pbText:display(r.pb), dyText:display(r.dy,"%")
        }));
      return {name, items};
    }).filter(group => group.items.length);
    this.setData({sections, shown:rows.length});
  }
});
