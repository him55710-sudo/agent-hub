export const brokerSchema = `
CREATE TABLE IF NOT EXISTS hub_broker_threads (
  thread_id uuid PRIMARY KEY,
  project_id text NOT NULL,
  title text NOT NULL,
  participants text[] NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  limits jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_broker_tokens (
  token_id uuid PRIMARY KEY,
  digest text UNIQUE NOT NULL,
  agent text NOT NULL,
  scopes text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz
);
CREATE INDEX IF NOT EXISTS hub_broker_tokens_agent ON hub_broker_tokens (agent);
CREATE TABLE IF NOT EXISTS hub_broker_tasks (
  task_id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES hub_broker_threads,
  requester_id text NOT NULL,
  assignee_id text NOT NULL,
  parent_task_id uuid REFERENCES hub_broker_tasks,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','in_progress','blocked','completed','failed')),
  result_message_id uuid,
  note text,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_broker_tasks_thread ON hub_broker_tasks (thread_id, updated_at);
CREATE TABLE IF NOT EXISTS hub_broker_messages (
  message_id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES hub_broker_threads,
  sender_id text NOT NULL,
  recipient_id text NOT NULL CHECK (recipient_id <> sender_id),
  task_id uuid REFERENCES hub_broker_tasks,
  message_type text NOT NULL CHECK (message_type IN ('REQUEST','INFORM','QUESTION','CRITIQUE','VOTE','RESULT','ACK','ERROR')),
  reply_to uuid REFERENCES hub_broker_messages,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  fingerprint text NOT NULL,
  UNIQUE (sender_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS hub_broker_messages_thread ON hub_broker_messages (thread_id, created_at, message_id);
CREATE TABLE IF NOT EXISTS hub_broker_delivery (
  message_id uuid PRIMARY KEY REFERENCES hub_broker_messages,
  recipient_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('mailbox','bridge')),
  state text NOT NULL CHECK (state IN ('available','queued','leased','waiting','received','failed','expired')),
  attempts integer NOT NULL DEFAULT 0,
  limit_attempts integer NOT NULL,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz,
  offered_at timestamptz,
  delivered_at timestamptz,
  received_at timestamptz,
  provider_receipt text,
  failure text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_broker_ready ON hub_broker_delivery (mode, state, next_at, lease_until);
CREATE INDEX IF NOT EXISTS hub_broker_inbox ON hub_broker_delivery (recipient_id, state, next_at);
CREATE TABLE IF NOT EXISTS hub_broker_ballots (
  thread_id uuid NOT NULL REFERENCES hub_broker_threads,
  voter_id text NOT NULL,
  candidate_id uuid NOT NULL REFERENCES hub_broker_messages,
  message_id uuid NOT NULL UNIQUE REFERENCES hub_broker_messages,
  PRIMARY KEY (thread_id, voter_id)
);
CREATE TABLE IF NOT EXISTS hub_broker_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id uuid REFERENCES hub_broker_threads,
  actor_id text NOT NULL,
  message_id uuid,
  task_id uuid,
  kind text NOT NULL,
  event_key text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, event_key)
);
CREATE INDEX IF NOT EXISTS hub_broker_events_thread ON hub_broker_events (thread_id, event_id);
`;
