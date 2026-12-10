"""从网页快照生成小程序内置数据和同一版本的在线 JSON。"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    source = (ROOT / "site/snapshot.js").read_text(encoding="utf-8").strip()
    rows = json.loads(source.removeprefix("window.ATLAS = ").removesuffix(";"))
    snapshot = json.dumps(rows, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (ROOT / "wechat/miniprogram/snapshot.js").write_text("module.exports = " + snapshot + ";\n", encoding="utf-8")
    (ROOT / "site/snapshot.json").write_text(snapshot + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
