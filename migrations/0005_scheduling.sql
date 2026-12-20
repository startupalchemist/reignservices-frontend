CREATE TABLE scheduling_resources (
 tenant text NOT NULL,id text NOT NULL,label text NOT NULL,duration_minutes integer NOT NULL CHECK(duration_minutes BETWEEN 5 AND 480),
 time_zone text NOT NULL,PRIMARY KEY(tenant,id)
);
--> statement-breakpoint
CREATE TABLE scheduling_windows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant text NOT NULL,resource_id text NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 FOREIGN KEY(tenant,resource_id) REFERENCES scheduling_resources(tenant,id)
);
--> statement-breakpoint
CREATE INDEX scheduling_windows_lookup ON scheduling_windows(tenant,resource_id,starts_at,ends_at);
--> statement-breakpoint
CREATE TABLE scheduling_bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant text NOT NULL,resource_id text NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 contact_name text NOT NULL,contact_email text NOT NULL,request_key uuid NOT NULL,
 status text NOT NULL CHECK(status IN ('confirmed','cancelled')),created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(tenant,request_key),
 FOREIGN KEY(tenant,resource_id) REFERENCES scheduling_resources(tenant,id)
);
--> statement-breakpoint
CREATE INDEX scheduling_bookings_lookup ON scheduling_bookings(tenant,resource_id,starts_at,ends_at) WHERE status='confirmed';
