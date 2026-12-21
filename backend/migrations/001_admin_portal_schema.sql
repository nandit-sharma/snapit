-- SnapIT Admin Portal — Optional Schema Extensions Migration
-- Safe & idempotent: does not modify or drop any existing mobile app tables
-- or Lost & Found tables/columns.
--
-- Run this in Supabase SQL Editor to enable full persistence for:
--   1. Campus blocks with geographical boundaries & default department mapping
--   2. Extended room/floor location metadata & QR code slugs
--   3. Complaint resolution evidence columns & resolved_at timestamp
--   4. User account active/suspended status toggle
--   5. Persistent administrator settings & SLA thresholds
--
-- Note: The Admin Portal backend works immediately with existing tables even
-- before this migration is run, gracefully flagging fields awaiting migration.

BEGIN;

-- 1. Campus Blocks (buildings/zones with GeoJSON boundary & default department)
CREATE TABLE IF NOT EXISTS public.campus_blocks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name varchar(120) NOT NULL UNIQUE,
    code varchar(32) NOT NULL UNIQUE,
    description text,
    default_department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
    boundary_geojson jsonb,
    center_lat double precision,
    center_lng double precision,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Extend existing public.locations table (backwards-compatible with mobile app)
ALTER TABLE public.locations
    ADD COLUMN IF NOT EXISTS block_id uuid REFERENCES public.campus_blocks(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS location_type varchar(32) NOT NULL DEFAULT 'room',
    ADD COLUMN IF NOT EXISTS qr_code_slug varchar(120),
    ADD COLUMN IF NOT EXISTS boundary_geojson jsonb,
    ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'locations_qr_code_slug_key'
    ) THEN
        ALTER TABLE public.locations
            ADD CONSTRAINT locations_qr_code_slug_key UNIQUE (qr_code_slug);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'locations_location_type_check'
    ) THEN
        ALTER TABLE public.locations
            ADD CONSTRAINT locations_location_type_check
            CHECK (location_type IN ('block', 'floor', 'room', 'zone'));
    END IF;
END $$;

-- 3. Optional department SLA override
ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS sla_hours integer CHECK (sla_hours IS NULL OR sla_hours > 0),
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 4. Resolution evidence & resolved timestamp on complaints
ALTER TABLE public.complaints
    ADD COLUMN IF NOT EXISTS resolution_evidence_url text,
    ADD COLUMN IF NOT EXISTS resolution_evidence_note text,
    ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

-- 5. Optional attachment URL on complaint_updates
ALTER TABLE public.complaint_updates
    ADD COLUMN IF NOT EXISTS attachment_url text;

-- 6. User account active/suspended status
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 7. Persistent admin settings (singleton row id='default')
CREATE TABLE IF NOT EXISTS public.admin_settings (
    id text PRIMARY KEY DEFAULT 'default',
    campus_name text NOT NULL DEFAULT 'SnapIT Campus',
    sla_hours_critical integer NOT NULL DEFAULT 6 CHECK (sla_hours_critical > 0),
    sla_hours_high integer NOT NULL DEFAULT 24 CHECK (sla_hours_high > 0),
    sla_hours_medium integer NOT NULL DEFAULT 48 CHECK (sla_hours_medium > 0),
    sla_hours_low integer NOT NULL DEFAULT 96 CHECK (sla_hours_low > 0),
    notify_critical boolean NOT NULL DEFAULT true,
    notify_overdue boolean NOT NULL DEFAULT true,
    notify_pending_feedback boolean NOT NULL DEFAULT true,
    auto_escalate_overdue boolean NOT NULL DEFAULT false,
    campus_center_lat double precision,
    campus_center_lng double precision,
    updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.admin_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- 8. Helpful indexes for admin portal analytics & filtering
CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_severity ON public.complaints(severity);
CREATE INDEX IF NOT EXISTS idx_complaints_department_id ON public.complaints(department_id);
CREATE INDEX IF NOT EXISTS idx_complaints_location_id ON public.complaints(location_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON public.complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaint_updates_complaint_id ON public.complaint_updates(complaint_id);
CREATE INDEX IF NOT EXISTS idx_locations_block_id ON public.locations(block_id);
CREATE INDEX IF NOT EXISTS idx_locations_building ON public.locations(building);

-- 9. Row-Level Security: block direct anon/client writes; FastAPI uses service key
ALTER TABLE public.campus_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;

-- Backfill resolved_at from complaint_updates for historically resolved complaints
UPDATE public.complaints c
SET resolved_at = sub.first_resolved_at
FROM (
    SELECT complaint_id, MIN(created_at) AS first_resolved_at
    FROM public.complaint_updates
    WHERE new_status = 'resolved'
    GROUP BY complaint_id
) sub
WHERE c.id = sub.complaint_id
  AND c.status = 'resolved'
  AND c.resolved_at IS NULL;

COMMIT;
