FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM base AS test
COPY *.py ./
RUN python -m unittest discover

FROM base AS runtime
COPY --from=test /app/accounts.py /app/auth.py /app/bank_transactions.py \
    /app/categories.py /app/category_rules.py /app/main.py /app/token_store.py \
    /app/transaction_store.py /app/transaction_sync.py /app/transactions.py ./
USER 10001:10001
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
