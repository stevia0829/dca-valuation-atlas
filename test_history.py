import json
import os
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest.mock import Mock, patch

from history import (CHART, KLINE, ZONE, calculate, closing_prices,
                     observations, previous_month, price_range, supplement)
from refresh import profitability


class HistoryTests(unittest.TestCase):
    def test_roe_units_and_fallback(self):
        self.assertEqual(profitability({"roe": .135}, 10, 2), (13.5, "雪球基金"))
        self.assertEqual(profitability({"roe": -.03}, None, 2)[0], -3)
        self.assertEqual(profitability({"roe": 0}, 10, 2)[0], 20)
        self.assertEqual(profitability({}, None, 2), (None, None))

    def test_calendar_and_observation_dates(self):
        self.assertEqual(previous_month("2024-03-01"), date(2024, 2, 1))
        self.assertEqual(previous_month("2025-01-23"), date(2024, 12, 1))
        t = int(datetime(2024, 2, 29, tzinfo=ZONE).timestamp())
        raw = {"pe": [[t, 12]], "pb": [[t + 86400, 1.5]]}
        self.assertEqual(observations("var S = " + json.dumps(raw) + ";"),
                         {date(2024, 2, 29): (12, None), date(2024, 3, 1): (None, 1.5)})
        with self.assertRaises(ValueError):
            observations("<html>no chart</html>")

    def test_roe_requires_sixty_distinct_months_with_variation(self):
        end = date(2025, 12, 1)
        series = {date(2021 + i // 12, i % 12 + 1, 25): (10, 1) for i in range(60)}
        series[date(2020, 12, 25)] = series[date(2026, 1, 25)] = (1, 25)
        self.assertTrue(calculate(series, {}, end)["flat"])
        series[date(2025, 12, 29)] = (10, 1.6)
        hist = calculate(series, {}, end)
        self.assertEqual((hist["months"], hist["roe5"]), (60, 10.1))
        series[date(2025, 12, 29)] = (0, 1.6)
        hist = calculate(series, {}, end)
        self.assertEqual((hist["months"], hist["roe5"]), (59, None))

    def test_only_matching_dates_and_positive_denominators(self):
        end = date(2025, 6, 1)
        last, one, three, five = [date(y, 6, 23) for y in (2025, 2024, 2022, 2020)]
        series = {last: (10, 2), one: (10, 1.25), three: (8, 1), five: (0, 2)}
        prices = {last: 110, one: 100, date(2022, 6, 24): 80, five: 90}
        h = calculate(series, prices, end)
        self.assertAlmostEqual(h["growth1"], 100 * (1.1 ** (365.2425/365) - 1), places=5)
        self.assertNotIn("growth3", h)
        self.assertNotIn("growth5", h)
        self.assertEqual(h["bases"], [
            dict(years=1, date="2024-06-23", earnings=10, book=80),
            dict(years=5, date="2020-06-23", earnings=None, book=45)])

    def test_one_unavailable_period_does_not_remove_others(self):
        def read(url):
            self.assertTrue(url.startswith(KLINE))
            day = url.split(",")[2]
            if day.startswith("2022"):
                raise TimeoutError()
            return json.dumps({"data": {"us.NDX": {"day": [[day, "open", "110"]]}}})
        prices, retry = closing_prices("NDX", date(2025, 2, 1), read)
        self.assertTrue(retry)
        self.assertEqual({d.year for d in prices}, {2025, 2024, 2020})

    def test_csi_symbol_checked(self):
        day = date(2024, 10, 15)
        response = {"data": [dict(indexCode="H30269", tradeDate="20241015", close=123),
                             dict(indexCode="H30094", tradeDate="20241015", close=456)]}
        read = Mock(return_value=json.dumps(response))
        self.assertEqual(price_range("CSIH30269", day, day, read), {day: 123})

    def test_daily_price_refresh_and_monthly_cache(self):
        row = dict(code="NDX", date="2026-01-09", pb=3)
        hist = dict(month="2025-12", roe5=15, bases=[dict(years=1, earnings=10, book=50)])
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "snapshot.js"
            target.write_text("window.ATLAS = " + json.dumps({"equities": [
                dict(row, close=101, history=hist)]}) + ";")
            read = Mock(side_effect=AssertionError("同日不应重复请求"))
            supplement([row], target, read)
            self.assertEqual((row["normalPe"], row["close"]), (20, 101))
            row.update(date="2026-01-12", pb=3.3)
            # 只有上次交易日的数据，不能以其冒充当日收盘价。
            read = Mock(return_value='{"data":{"us.NDX":{"day":[["2026-01-09",0,101]]}}}')
            supplement([row], target, read)
            self.assertEqual((row["normalPe"], row["close"]), (22, None))
            read.assert_called_once()

    @patch.dict(os.environ, {"GITHUB_ACTIONS": ""})
    def test_unavailable_history_preserves_valuation(self):
        row = dict(code="HKHSTECH", date="2026-01-09", pb=2, roe=12)
        with tempfile.TemporaryDirectory() as folder:
            read = Mock(side_effect=OSError("offline"))
            supplement([row], Path(folder) / "snapshot.js", read)
            read.assert_called_once_with(CHART + "HKHSTECH")
            self.assertEqual((row["pb"], row["roe"], row["history"], row["normalPe"]),
                             (2, 12, None, None))
