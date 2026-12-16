# Backend token storage

The backend stores the bank refresh token encrypted in PostgreSQL. Access tokens
remain in memory. When the server restarts, the first bank API request uses the
stored refresh token to obtain a new access token.

1. Install the backend requirements in the virtual environment.
2. Set `DATABASE_URL` in `backend/.env`.
3. Generate an encryption key with:
   `./venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`
4. Add the generated value to `backend/.env` as `BANK_TOKEN_ENCRYPTION_KEY`.
   Keep it secret and back it up separately from the database. Losing or changing
   the key makes the stored token unreadable.
5. Start PostgreSQL and the backend, then complete `/auth/login` once. The backend
   creates the token table on first use; the database user needs table-creation
   permissions.

The token store is for one bank connection and the endpoints are not protected
by application authentication. Keep the server local. Token expiry is not
tracked yet; `/auth/refresh` can be used to refresh an expired access token.
