# JanSetu — An Intelligent Grievance Redressal Ecosystem

Transformative Grievance Redressal Portal built with **JSX + React + Vite** on the frontend and **Python + FastAPI + XAMPP MySQL + Hybrid Vector RAG** on the backend, grounded in the Nanded District dataset (`datasets/`).

## Key Capabilities
- **Multilingual Conversational & Voice Intake**: Understands Marathi (`mr-IN` + Romanized), Hindi (`hi-IN` + Hinglish), and English (`en-IN`), extracts Nanded taluka/locality entities, masks PII, and generates structured drafts with clarification prompts when needed.
- **Vector RAG Precedent Memory**: Hybrid word + character n-gram TF-IDF cosine similarity over all 800+ grievances (`mock_grievance_history.csv`), surfacing past resolutions and SLA outcomes strictly as supporting evidence.
- **Non-Merging Duplicate Cluster Detection**: Flags semantic + location + time-window clusters while preserving every individual `grievance_id` and status history.
- **Dynamic Policy Gates**: Reads `sensitive`, `identity_hiding`, `auto_resolution_allowed`, `sla_days`, and `default_priority` dynamically from `datasets/grievance_category_master.csv`. Sensitive cases are always routed to mandatory human review with identity shielding and can **never** be auto-closed by AI (enforced with HTTP 403 guardrail).
- **Proactive SLA Delay Predictor**: Computes `submission_date + sla_days`, scores delay risk from historical category breach rates and department backlogs, and triggers proactive pre-breach escalations.
- **Autonomous Tool Execution & Observability**: Creates mock work orders (`WO-xxxxx`), logs simulated department webhook/email notifications (`MOCK-WEBHOOK-D001..D020`, `is_real_contact=False`), records immutable audit logs (`AUD-xxxxx`), and captures 8-step agent execution traces (`TRC-xxxxx`).

## Running Locally

### 1. Start the Python Backend (FastAPI on port 8000)
```powershell
backend\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
```

### 2. Start the Vite + JSX Frontend (port 5173)
```powershell
npm --prefix frontend run dev
```

### 3. Run Automated Verification Tests
```powershell
backend\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py -v
```

## Running with XAMPP (MySQL Primary Storage + Apache Port 8080)

1. Install/open **XAMPP Control Panel** and start **MySQL** (port `3306`) and **Apache**.
2. Configure Apache reverse-proxy + build `frontend/dist` (one-time):
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\xampp\setup_xampp.ps1 -XamppDir C:\xampp -ApachePort 8080
   ```
3. Start FastAPI connected to XAMPP MySQL (`jansetu_grievance`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\xampp\start_backend_mysql.ps1
   ```
4. Open in browser:
   - **App**: `http://localhost:8080/`
   - **phpMyAdmin** (live SQL tables, columns, FKs & rows): `http://localhost:8080/phpmyadmin`
   - **Manual DDL** (if importing manually): [backend/sql/schema_mysql.sql](backend/sql/schema_mysql.sql)

