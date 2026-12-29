# AnaChat Vercel Serverless API (`anachat-vercel`)

Ready-to-deploy **Vercel Serverless API** with zero npm dependencies (`fetch` only!).

## Important Note (Honest Architecture)
- **Vercel Serverless does NOT support raw WebSockets (`wss://`).**
- Use **Vercel** for:
  - Always-on **Registered Users Directory** (Admin sees every user even when phones are offline!)
  - **Admin User Moderation** (verify / suspend / role updates)
  - Optional **60-second TTL HTTP Polling** signal relay (`Upstash Redis`)
- Keep your already-live **Render WebSocket** (`wss://anachatrelay.onrender.com`) for **instant 50ms realtime chats & WebRTC video calls** *(best hybrid setup!)*.

## Endpoints
- `GET /api/health` — status & active storage backend
- `POST /api/users/register` — register/update user public metadata (NO passwords, NO chats, NO media)
- `GET /api/users` — list all registered users (for `AnaChatAdmin`)
- `PATCH /api/users` — Admin update user (`verified`, `suspended`, `role`)
- `DELETE /api/users?handle=@user` — Admin remove user from directory
- `POST /api/signal/send` — enqueue transient signaling packet (auto-expires in 60s, Upstash Redis)
- `GET /api/signal/poll?room=anachat-prod&partnerCode=ABC123` — drain transient packets

## Deploy on Vercel (2 Minutes)
1. Push this `anachat-vercel` folder to GitHub → import in **Vercel**.
2. Add **one** free database in **Vercel → Storage / Environment Variables**:
   - **Recommended — Upstash Redis:** `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`
   - **OR Supabase PostgreSQL:** `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY`
     ```sql
     create table anachat_users (
       handle text primary key,
       id text,
       name text,
       phone text,
       role text default 'User',
       bio text default '',
       avatar_class text default 'av-rose',
       partner_code text default '',
       verified boolean default false,
       suspended boolean default false,
       presence text default 'online',
       last_seen bigint default 0
     );
     ```
3. Optional: set `ADMIN_API_KEY` for protecting `/api/users` GET/PATCH.
4. Deploy! Copy your `https://your-project.vercel.app` URL and share it — I'll wire both `AnaChat.apk` and `AnaChatAdmin.apk` straight to it!
