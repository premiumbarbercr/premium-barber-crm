-- Wipe transactional demo data so the unified flow can be validated end-to-end.
-- Keeps: clients, barbers, services, products, categories, settings, roles, users.
-- Removes: tickets, sales, payments, appointments, related notifications/messages.

BEGIN;

DELETE FROM public.closed_sale_items;
DELETE FROM public.closed_sales;
DELETE FROM public.ticket_items;
DELETE FROM public.tickets;
DELETE FROM public.appointment_services;
DELETE FROM public.appointments;
DELETE FROM public.barber_payments;
DELETE FROM public.product_sales;
DELETE FROM public.sales_recommendation_items;
DELETE FROM public.sales_recommendations;
DELETE FROM public.daily_closings;
DELETE FROM public.message_reads;
DELETE FROM public.messages;
DELETE FROM public.message_threads;
DELETE FROM public.internal_message_reads;
DELETE FROM public.internal_messages WHERE source = 'system';
DELETE FROM public.notifications;

COMMIT;