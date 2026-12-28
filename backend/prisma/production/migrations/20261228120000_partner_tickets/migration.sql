-- Help tickets: questions super distributors, distributors and CSPs send to Relive, and the answers.
-- Only adds two new tables; nothing that exists is changed.
CREATE TYPE "TicketTopic" AS ENUM ('COMMISSION', 'QR_CODE', 'CUSTOMER', 'PARTNERS', 'ACCOUNT', 'OTHER');
-- OPEN: waiting for Relive. ANSWERED: Relive wrote last. In this order, the ones to answer sort first.
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'ANSWERED', 'CLOSED');

CREATE TABLE "partner_tickets" (
  "id" UUID NOT NULL,
  "number" SERIAL NOT NULL,
  "partner_id" UUID NOT NULL,
  "topic" "TicketTopic" NOT NULL,
  "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
  "unread" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_tickets_pkey" PRIMARY KEY ("id"),
  -- Restrict: a partner with tickets is archived instead of deleted.
  CONSTRAINT "partner_tickets_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "partner_tickets_number_key" ON "partner_tickets" ("number");
CREATE INDEX "partner_tickets_partner_idx" ON "partner_tickets" ("partner_id", "last_message_at");
CREATE INDEX "partner_tickets_status_idx" ON "partner_tickets" ("status", "last_message_at");

CREATE TABLE "partner_ticket_messages" (
  "id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "from_relive" BOOLEAN NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_ticket_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_ticket_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "partner_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "partner_ticket_messages_ticket_idx" ON "partner_ticket_messages" ("ticket_id", "created_at");
