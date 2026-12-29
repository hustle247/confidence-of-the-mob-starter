-- =============================================================================
-- ASK FRED — HISTORICAL RESEARCH ARCHIVE
-- Migration 0004: Switch public.public_archive_pages to SECURITY INVOKER
-- =============================================================================
-- Resolves Supabase Security Advisor warning for SECURITY DEFINER views.
-- Underlying tables (public.documents, public.document_pages) already enforce
-- strict anon/authenticated RLS policies allowing ONLY published, approved,
-- public, non-synthetic records, matching the view's WHERE clause.
-- =============================================================================

alter view public.public_archive_pages set (security_invoker = true);
