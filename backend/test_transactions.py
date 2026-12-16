import unittest
from datetime import date, datetime
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import httpx
from fastapi.testclient import TestClient

import auth
import bank_transactions
import main
import transactions


class TransactionsTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.clock = patch.object(transactions, "datetime")
        mock_datetime = self.clock.start()
        mock_datetime.now.return_value = datetime(
            2026, 12, 16, 15, 0, tzinfo=ZoneInfo("Europe/Oslo")
        )
        self.addCleanup(self.clock.stop)

    def test_default_dates_and_unmodified_response(self):
        data = {"transactions": [{"id": "test", "amount": -12.34}], "errors": []}
        with patch.object(
            transactions, "fetch_transactions", new_callable=AsyncMock, return_value=data
        ) as fetch:
            response = self.client.get(
                "/sparebank/transactions", params={"account_key": "test-key"}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), data)
        self.assertEqual(response.headers["cache-control"], "no-store")
        fetch.assert_awaited_once_with("test-key", date(2026, 12, 1), date(2026, 12, 16))

    def test_custom_and_individually_optional_dates(self):
        cases = [
            ({"from_date": "2026-11-02", "to_date": "2026-11-30"},
             date(2026, 11, 2), date(2026, 11, 30)),
            ({"from_date": "2026-12-03"}, date(2026, 12, 3), date(2026, 12, 16)),
            ({"to_date": "2026-12-10"}, date(2026, 12, 1), date(2026, 12, 10)),
        ]
        for params, start, end in cases:
            with self.subTest(params=params), patch.object(
                transactions, "fetch_transactions", new_callable=AsyncMock,
                return_value={"transactions": []},
            ) as fetch:
                response = self.client.get(
                    "/sparebank/transactions",
                    params={"account_key": "test-key", **params},
                )
                self.assertEqual(response.status_code, 200)
                fetch.assert_awaited_once_with("test-key", start, end)

    def test_invalid_queries_do_not_call_bank(self):
        for params in [
            {},
            {"account_key": " "},
            {"account_key": "test", "from_date": "not-a-date"},
            {"account_key": "test", "from_date": "2026-12-17"},
            {"account_key": "test", "to_date": "2026-11-30"},
        ]:
            with self.subTest(params=params), patch.object(
                transactions, "fetch_transactions", new_callable=AsyncMock
            ) as fetch:
                response = self.client.get("/sparebank/transactions", params=params)
                self.assertEqual(response.status_code, 422)
                fetch.assert_not_awaited()

    def test_bank_request_uses_token_dates_and_all_sources(self):
        data = {"transactions": [{"id": "test"}]}
        with patch.object(auth, "access_token", "test-token"), patch.object(
            bank_transactions.httpx.AsyncClient, "get", new_callable=AsyncMock,
            return_value=httpx.Response(200, json=data),
        ) as get:
            response = self.client.get(
                "/sparebank/transactions", params={"account_key": "test-key"}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), data)
        get.assert_awaited_once_with(
            "https://api.sparebank1.no/personal/banking/transactions",
            params={
                "accountKey": "test-key", "fromDate": "2026-12-01",
                "toDate": "2026-12-16", "Transaction source": "ALL",
            },
            headers={
                "Authorization": "Bearer test-token",
                "Accept": "application/vnd.sparebank1.v1+json; charset=utf-8",
            },
        )

    def test_bank_errors_and_partial_responses_are_reported(self):
        cases = [
            (httpx.Response(401), 401),
            (httpx.Response(403), 403),
            (httpx.Response(500), 502),
            (httpx.Response(200, text="invalid"), 502),
            (httpx.Response(200, json={"transactions": "invalid"}), 502),
            (httpx.Response(200, json={"transactions": [], "errors": ["RECENT_TRANSACTIONS_FAILED"]}), 502),
            (httpx.ConnectError("unavailable"), 502),
        ]
        for result, status in cases:
            with self.subTest(status=status, result=result), patch.object(
                auth, "access_token", "test-token"
            ), patch.object(
                bank_transactions.httpx.AsyncClient, "get", new_callable=AsyncMock,
                side_effect=result if isinstance(result, Exception) else None,
                return_value=result,
            ):
                response = self.client.get(
                    "/sparebank/transactions", params={"account_key": "test-key"}
                )
                self.assertEqual(response.status_code, status)


class TransactionBankRequestTests(unittest.IsolatedAsyncioTestCase):
    async def test_optional_row_limit_is_sent_to_the_bank(self):
        with patch.object(auth, "access_token", "test-token"), patch.object(
            bank_transactions.httpx.AsyncClient, "get", new_callable=AsyncMock,
            return_value=httpx.Response(200, json={"transactions": []}),
        ) as get:
            await bank_transactions.fetch_transactions(
                "test-key", date(2026, 12, 1), date(2026, 12, 16), row_limit=10000
            )
        self.assertEqual(get.await_args.kwargs["params"]["rowLimit"], "10000")


if __name__ == "__main__":
    unittest.main()
