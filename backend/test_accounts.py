import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient

import accounts
import auth
import main


class AccountsTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def test_requires_authentication(self):
        with patch.object(auth, "access_token", None), patch.object(
            accounts.httpx.AsyncClient, "get", new_callable=AsyncMock
        ) as get, patch.object(
            auth, "refresh_access_token", new_callable=AsyncMock,
            side_effect=HTTPException(status_code=401, detail="Authenticate first"),
        ):
            response = self.client.get("/sparebank/accounts")
        self.assertEqual(response.status_code, 401)
        get.assert_not_awaited()

    def test_returns_accounts_and_sends_expected_bank_request(self):
        data = {"accounts": [{"key": "test-key", "balance": 12.34}]}
        with patch.object(auth, "access_token", "test-token"), patch.object(
            accounts.httpx.AsyncClient, "get", new_callable=AsyncMock,
            return_value=httpx.Response(200, json=data),
        ) as get:
            response = self.client.get("/sparebank/accounts")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), data)
        self.assertEqual(response.headers["cache-control"], "no-store")
        get.assert_awaited_once_with(
            "https://api.sparebank1.no/personal/banking/accounts",
            headers={
                "Authorization": "Bearer test-token",
                "Accept": "application/vnd.sparebank1.v1+json; charset=utf-8",
            },
        )

    def test_bank_failures_are_reported(self):
        for bank_status, expected_status in [(401, 401), (403, 403), (500, 502)]:
            with self.subTest(bank_status=bank_status), patch.object(
                auth, "access_token", "test-token"
            ), patch.object(
                accounts.httpx.AsyncClient, "get", new_callable=AsyncMock,
                return_value=httpx.Response(bank_status),
            ):
                response = self.client.get("/sparebank/accounts")
                self.assertEqual(response.status_code, expected_status)

    def test_network_and_invalid_responses_are_reported(self):
        for result in [
            httpx.ConnectError("connection failed"),
            httpx.Response(200, text="not json"),
            httpx.Response(200, json={"accounts": "invalid"}),
        ]:
            with self.subTest(result=result), patch.object(
                auth, "access_token", "test-token"
            ), patch.object(
                accounts.httpx.AsyncClient, "get", new_callable=AsyncMock,
                side_effect=result if isinstance(result, Exception) else None,
                return_value=result,
            ):
                response = self.client.get("/sparebank/accounts")
                self.assertEqual(response.status_code, 502)


if __name__ == "__main__":
    unittest.main()
