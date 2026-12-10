import json
import unittest
from datetime import date
from unittest.mock import patch
from refresh import equity_rows, history_row, valuation


class ValuationTests(unittest.TestCase):
    def test_missing_and_zero(self):
        self.assertEqual(valuation({"pe": 12, "pe_percentile": 0}, "pe"), (12, 0))
        self.assertEqual(valuation({"pe": -2, "pe_percentile": 0}, "pe"), (None, None))
        self.assertEqual(valuation({"pb": 1, "pb_percentile": 12}, "pb"), (1, None))

    def test_source_primary_metric(self):
        raw = dict(index_code="SZ399986", name="中证银行", ttype="3", pb_flag=True,
                   pe=6, pb=.8, pe_percentile=.8, pb_percentile=.1, yeild=.04, ts=1796832000000)
        response = dict(result_code=0, data=dict(items=[raw], total_pages=1, total_items=1))
        with patch("refresh.fetch", return_value=json.dumps(response)):
            r, = equity_rows()
        self.assertEqual((r["date"], r["metric"], r["rank"], r["dy"]), ("2026-12-10", "PB", 10, 4))

    def test_tied_monthly_and_rolling_window(self):
        points = {date(2015 + i // 12, i % 12 + 1, 1): 100 for i in range(132)}
        points[min(points)] = 50
        r = history_row("gold", "黄金", points, monthly=True)
        self.assertEqual((r["count"], r["rank"], r["start"]), (120, 50, "2016-01-01"))

    def test_short_history(self):
        r = history_row("2Y", "美国国债", {date(2025, 1, 2): 3.2})
        self.assertIsNone(r["rank"])
