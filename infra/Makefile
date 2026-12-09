COMPOSE := docker compose -f docker-compose.yml
DATABASE_URL ?= postgres://milestone:milestone@localhost:5432/milestone

.PHONY: db-up db-down db-reset db-logs migrate integration

db-up:
	$(COMPOSE) up -d db
	@echo "waiting for postgres..."
	@until $(COMPOSE) exec -T db pg_isready -U $${POSTGRES_USER:-milestone} >/dev/null 2>&1; do sleep 1; done
	@echo "postgres ready at $(DATABASE_URL)"

db-down:
	$(COMPOSE) down

db-reset:
	$(COMPOSE) down -v
	$(MAKE) db-up

db-logs:
	$(COMPOSE) logs -f db

migrate:
	cd .. && DATABASE_URL=$(DATABASE_URL) pnpm --filter @mainspring/backend migrate

integration:
	cd .. && DATABASE_URL=$(DATABASE_URL) pnpm -w test:integration
