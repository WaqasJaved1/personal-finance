import time
import unittest
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlparse

import httpx
from fastapi.testclient import TestClient

import auth
import main


class MemoryTokenStore:
    def __init__(self):
        self.token = None

    async def load(self):
        return self.token

    async def save(self, token):
        self.token = token


class OAuthStateTests(unittest.TestCase):
    def setUp(self):
        auth.pending_oauth_states.clear()
        self.client = TestClient(main.app)
        self.config = patch.multiple(
            auth,
            CLIENT_ID="client",
            CLIENT_SECRET="secret",
            REDIRECT_URI="http://testserver/auth/callback",
            FIN_INST="bank",
            FRONTEND_URL=None,
            access_token=None,
        )
        self.config.start()
        self.addCleanup(self.config.stop)
        self.store = MemoryTokenStore()

        @asynccontextmanager
        async def open_store():
            yield self.store

        self.store_patch = patch.object(auth.token_store, "open_store", open_store)
        self.store_patch.start()
        self.addCleanup(self.store_patch.stop)
        self.addCleanup(self.client.close)
        self.addCleanup(auth.pending_oauth_states.clear)

    def login(self, client):
        response = client.get("/auth/login", follow_redirects=False)
        state = parse_qs(urlparse(response.headers["location"]).query)["state"][0]
        return state, response.cookies["bank_oauth_session"]

    def test_valid_state_is_exchanged_once(self):
        state, session = self.login(self.client)
        token_response = httpx.Response(
            200, json={"access_token": "access", "refresh_token": "refresh"}
        )
        with patch.object(
            auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
            return_value=token_response,
        ) as post:
            response = self.client.get(
                "/auth/callback", params={"code": "code", "state": state}
            )
            replay = self.client.get(
                "/auth/callback",
                params={"code": "code", "state": state},
                headers={"cookie": f"bank_oauth_session={session}"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(post.await_count, 1)
        self.assertEqual(post.await_args.kwargs["data"]["state"], state)
        self.assertEqual(replay.status_code, 400)

    def test_state_is_bound_to_browser_and_invalid_state_does_not_consume_it(self):
        state, _ = self.login(self.client)
        with TestClient(main.app) as other, TestClient(main.app) as no_cookie:
            other_state, _ = self.login(other)
            wrong_browser = other.get(
                "/auth/callback", params={"code": "code", "state": state}
            )
            missing_cookie = no_cookie.get(
                "/auth/callback", params={"code": "code", "state": state}
            )

        self.assertEqual(wrong_browser.status_code, 400)
        self.assertEqual(missing_cookie.status_code, 400)
        self.assertNotEqual(state, other_state)
        self.assertEqual(len(auth.pending_oauth_states), 2)

    def test_expired_state_is_rejected(self):
        state, session = self.login(self.client)
        auth.pending_oauth_states[session] = (state, time.monotonic() - 1)
        response = self.client.get(
            "/auth/callback", params={"code": "code", "state": state}
        )
        self.assertEqual(response.status_code, 400)

    def test_multiple_browsers_can_complete_their_own_logins(self):
        state, _ = self.login(self.client)
        with TestClient(main.app) as other:
            other_state, _ = self.login(other)
            token_response = httpx.Response(200, json={"access_token": "access"})
            with patch.object(
                auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
                return_value=token_response,
            ):
                first = self.client.get(
                    "/auth/callback", params={"code": "code", "state": state}
                )
                second = other.get(
                    "/auth/callback", params={"code": "code", "state": other_state}
                )

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)

    def test_https_callback_uses_secure_cookie(self):
        with patch.object(auth, "REDIRECT_URI", "https://example.com/auth/callback"):
            response = self.client.get("/auth/login", follow_redirects=False)
        cookie = response.headers["set-cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=lax", cookie)
        self.assertIn("Secure", cookie)

    def test_bank_endpoint_uses_login_and_refreshed_tokens(self):
        self.assertEqual(self.client.get("/sparebank/helloworld").status_code, 401)
        state, _ = self.login(self.client)
        token_responses = [
            httpx.Response(200, json={
                "access_token": "first-access", "refresh_token": "refresh"
            }),
            httpx.Response(200, json={"access_token": "new-access"}),
        ]
        with patch.object(
            auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
            side_effect=token_responses,
        ) as post, patch.object(
            main.httpx.AsyncClient, "get", new_callable=AsyncMock,
            return_value=httpx.Response(200, json={"message": "hello"}),
        ) as get:
            callback = self.client.get(
                "/auth/callback", params={"code": "code", "state": state}
            )
            first = self.client.get("/sparebank/helloworld")
            refreshed = self.client.post("/auth/refresh")
            second = self.client.get("/sparebank/helloworld")

        self.assertEqual(callback.status_code, 200)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(refreshed.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(post.await_args_list[1].kwargs["data"]["refresh_token"], "refresh")
        self.assertEqual(
            [call.kwargs["headers"]["Authorization"] for call in get.await_args_list],
            ["Bearer first-access", "Bearer new-access"],
        )

    def test_refresh_token_restores_access_after_restart_and_rotation(self):
        state, _ = self.login(self.client)
        token_responses = [
            httpx.Response(200, json={
                "access_token": "first", "refresh_token": "refresh-1"
            }),
            httpx.Response(200, json={
                "access_token": "second", "refresh_token": "refresh-2"
            }),
            httpx.Response(200, json={"access_token": "third"}),
        ]
        with patch.object(
            auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
            side_effect=token_responses,
        ) as post, patch.object(
            main.httpx.AsyncClient, "get", new_callable=AsyncMock,
            return_value=httpx.Response(200, json={"accounts": []}),
        ) as get:
            callback = self.client.get(
                "/auth/callback", params={"code": "code", "state": state}
            )
            auth.access_token = None
            first = self.client.get("/sparebank/accounts")
            auth.access_token = None
            second = self.client.get("/sparebank/accounts")

        self.assertEqual(callback.status_code, 200)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(self.store.token, "refresh-2")
        self.assertEqual(
            [call.kwargs["data"]["refresh_token"] for call in post.await_args_list[1:]],
            ["refresh-1", "refresh-2"],
        )
        self.assertEqual(
            [call.kwargs["headers"]["Authorization"] for call in get.await_args_list],
            ["Bearer second", "Bearer third"],
        )

    def test_storage_failure_does_not_claim_login_succeeded(self):
        state, _ = self.login(self.client)
        with patch.object(
            self.store, "save", new_callable=AsyncMock,
            side_effect=auth.token_store.TokenStoreError("Storage unavailable"),
        ), patch.object(
            auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
            return_value=httpx.Response(200, json={
                "access_token": "access", "refresh_token": "refresh"
            }),
        ):
            response = self.client.get(
                "/auth/callback", params={"code": "code", "state": state}
            )
        self.assertEqual(response.status_code, 503)
        self.assertIsNone(auth.access_token)

    def test_local_frontend_redirect_only_after_successful_exchange(self):
        with patch.object(auth, "FRONTEND_URL", "http://localhost:5173/"):
            state, _ = self.login(self.client)
            with patch.object(
                auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
                return_value=httpx.Response(200, json={
                    "access_token": "access", "refresh_token": "refresh"
                }),
            ):
                response = self.client.get(
                    "/auth/callback", params={"code": "code", "state": state},
                    follow_redirects=False,
                )
        self.assertEqual(response.status_code, 303)
        self.assertEqual(response.headers["location"], "http://localhost:5173/")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("Max-Age=0", response.headers["set-cookie"])
        self.assertEqual(self.store.token, "refresh")
        self.assertNotIn("access", response.headers["location"])

    def test_frontend_configuration_cannot_redirect_to_remote_sites(self):
        for url in ["https://example.com", "http://localhost.evil.com",
                    "http://user@localhost:5173", "http://localhost:5173/?token=x"]:
            with self.subTest(url=url), patch.object(auth, "FRONTEND_URL", url):
                response = self.client.get("/auth/login", follow_redirects=False)
                self.assertEqual(response.status_code, 500)
        self.assertEqual(auth.pending_oauth_states, {})

    def test_callback_failure_does_not_redirect_to_frontend(self):
        with patch.object(auth, "FRONTEND_URL", "http://localhost:5173"):
            state, _ = self.login(self.client)
            with patch.object(
                auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
                side_effect=httpx.ConnectError("unavailable"),
            ):
                response = self.client.get(
                    "/auth/callback", params={"code": "code", "state": state},
                    follow_redirects=False,
                )
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("location", response.headers)
        self.assertIsNone(auth.access_token)

    def test_rejected_refresh_requires_login_without_erasing_stored_token(self):
        self.store.token = "refresh-token"
        with patch.object(
            auth.httpx.AsyncClient, "post", new_callable=AsyncMock,
            return_value=httpx.Response(400, json={"error": "invalid_grant"}),
        ):
            response = self.client.get("/sparebank/accounts")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(self.store.token, "refresh-token")
        self.assertIsNone(auth.access_token)


if __name__ == "__main__":
    unittest.main()
