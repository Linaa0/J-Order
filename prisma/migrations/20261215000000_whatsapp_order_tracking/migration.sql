-- WhatsApp ordering and customer confirmations
ALTER TABLE "orders" ADD COLUMN "whatsapp_sent_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "customer_confirmed_delivery_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "customer_reported_payment_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "customer_payment_note" TEXT;
