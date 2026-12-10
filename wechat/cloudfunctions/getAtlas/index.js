const https = require("https");
const source = "https://stevia0829.github.io/dca-valuation-atlas/snapshot.json";

exports.main = () => new Promise((resolve, reject) => {
  const request = https.get(source, response => {
    if (response.statusCode !== 200) {
      response.resume();
      reject(new Error("数据服务返回 " + response.statusCode));
      return;
    }
    let body = "";
    response.setEncoding("utf8");
    response.on("error", reject);
    response.on("data", chunk => { body += chunk; });
    response.on("end", () => {
      try {
        const snapshot = JSON.parse(body);
        if (!snapshot.equities?.length || !snapshot.macro?.length) throw new Error("快照缺少数据");
        resolve(snapshot);
      } catch (error) { reject(error); }
    });
  });
  request.on("error", reject);
  request.setTimeout(7000, () => request.destroy(new Error("上游请求超时")));
});
