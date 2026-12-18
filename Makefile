.PHONY: setup dev backend frontend

BACKEND_PORT ?= 8000
FRONTEND_PORT ?= 3000

setup:
	cd backend && python3 -m venv .venv && .venv/bin/pip install -q -e .
	cd frontend && pnpm install

backend:
	cd backend && .venv/bin/uvicorn app.main:app --reload --port $(BACKEND_PORT)

frontend:
	cd frontend && NEXT_PUBLIC_API_URL=http://localhost:$(BACKEND_PORT) pnpm dev --port $(FRONTEND_PORT)

# run both; Ctrl+C stops both
dev:
	@trap 'kill 0' INT TERM EXIT; \
	$(MAKE) --no-print-directory backend & \
	$(MAKE) --no-print-directory frontend & \
	wait
