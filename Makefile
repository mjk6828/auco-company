.PHONY: setup dev backend frontend test

BACKEND_PORT ?= 8000
FRONTEND_PORT ?= 3000

setup:
	cd backend && python3 -m venv .venv && .venv/bin/pip install -q -e '.[dev]'
	cd frontend && pnpm install

backend:
	# employee claude processes ask approvals at /mcp on this same port; graceful-shutdown timeout so an
	# approval still waiting for an answer does not hold up Ctrl+C or a --reload
	cd backend && AUTOCO_MCP_URL=http://127.0.0.1:$(BACKEND_PORT)/mcp .venv/bin/uvicorn app.main:app --reload \
		--port $(BACKEND_PORT) --timeout-graceful-shutdown 5

frontend:
	cd frontend && NEXT_PUBLIC_API_URL=http://localhost:$(BACKEND_PORT) pnpm dev --port $(FRONTEND_PORT)

# automated tests (never call the real claude CLI)
test:
	cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest -q
	cd frontend && pnpm test

# run both; Ctrl+C stops both
dev:
	@trap 'kill 0' INT TERM EXIT; \
	$(MAKE) --no-print-directory backend & \
	$(MAKE) --no-print-directory frontend & \
	wait
