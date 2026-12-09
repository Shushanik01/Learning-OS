# Learning OS

> A personal Learning Operating System for organizing knowledge, managing learning activities, tracking professional growth, and building consistent learning habits.

**Learning OS** is a personal learning workspace designed to bring different areas of continuous learning into one structured environment. It helps organize learning paths, track study sessions, manage notes and resources, practice Data Structures & Algorithms, prepare for technical interviews, and monitor long-term progress.

The project is being developed as a personal, full-stack application with a focus on maintainability, data integrity, security, and a responsive user experience.

---

## Table of Contents

- [Vision](#vision)
- [Core Features](#core-features)
- [Learning Areas](#learning-areas)
- [Technology Stack](#technology-stack)
- [Architecture](#architecture)
- [Data Management](#data-management)
- [Security](#security)
- [Backup & Recovery](#backup--recovery)
- [Deployment](#deployment)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Development Roadmap](#development-roadmap)
- [Requirements and Documentation](#requirements-and-documentation)
- [Project Scope](#project-scope)
- [Project Status](#project-status)

---

## Vision

The goal of Learning OS is to create a centralized environment for continuous learning and professional development.

Instead of spreading learning materials, study records, notes, books, courses, and progress tracking across multiple applications, Learning OS brings them together into one personal workspace.

The system is designed around three principles:

- **Structured Learning** — organize knowledge into learning directions, topics, and subtopics.
- **Consistent Practice** — track study sessions, practice DSA problems, and revisit important concepts.
- **Measurable Growth** — understand learning progress through meaningful statistics and activity history.

Learning OS is intended to be more than a task manager or a collection of notes. It is a long-term environment for building and maintaining technical knowledge.

## Core Features

The following capabilities are part of the planned product scope.

### 1. Personal Dashboard

A centralized overview of the learning journey.

- Learning journey overview
- Future professional identity
- Personal Bible verse
- Overall learning statistics
- Today's focus
- Weekly progress
- Active learning paths
- Quick actions
- Recent activity

### 2. Learning Directions & Topics

Organize learning into independent directions and hierarchical topics.

- Create and manage learning directions
- Create nested topics and subtopics
- Track topic status and difficulty
- Organize topics with custom ordering
- Associate notes and resources with multiple learning directions and topics
- Track learning progress

### 3. Notes & Resources

A reusable system for collecting and organizing learning materials.

**Notes**
- Create and edit notes
- Support Markdown and plain text
- Categorize notes by type
- Associate notes with multiple topics and learning directions
- Organize notes using tags

**Resources**
- Save articles, videos, websites, documents, and repositories
- Add descriptions and external URLs
- Associate resources with learning topics
- Organize resources using shared tags
- Attach supported files

### 4. Study Tracking

Track actual time spent learning.

- Start, pause, resume, and stop learning sessions
- Associate sessions with learning directions and optional topics
- Support timer-based and manually recorded sessions
- Keep a history of completed sessions
- Calculate actual study duration, excluding pauses
- Restore active timer state after browser closure or application restart
- Allow only one active learning session at a time

### 5. Weekly Planner

A simple personal weekly timetable.

- Monday-to-Sunday weekly structure
- Add, edit, and delete scheduled learning activities
- Assign activities to learning directions and optional topics
- Set planned duration and optional time
- Preserve previous weeks as historical schedules

The Planner is intentionally designed as a timetable, not a task management system. It does not track task completion or calculate planned-versus-actual performance.

### 6. Reviews & Revision

A persistent review system for revisiting previously learned concepts.

- Create review items manually or from supported learning activities
- Schedule future reviews
- Rate reviews using Again, Hard, Good, and Easy
- Automatically calculate the next review date based on the selected rating
- Manually adjust the next review date
- Track upcoming, due, overdue, completed, and archived reviews
- Preserve review history

Initial review intervals:

| Rating | Next Review |
|---|---:|
| Again | 1 day |
| Hard | 10 days |
| Good | 30 days |
| Easy | 90 days |

### 7. Data Structures & Algorithms

A pattern-based environment for systematic problem-solving practice.

- Organize problems by DSA patterns
- Associate problems with multiple patterns
- Track individual problem status
- Maintain multiple attempts per problem
- Record approaches, mistakes, solutions, and time spent
- Track progress per pattern and across all DSA problems
- Analyze problem-solving performance

### 8. Interview Preparation

A user-curated interview preparation workspace.

**Theory**
- Create and organize interview theory items
- Add explanations, notes, and difficulty levels
- Track learning status
- Associate theory with learning directions and topics
- Connect theory items to Reviews & Revision

**Practice**
- Organize practical interview exercises
- Work with practice tasks and DSA problems
- Record attempts and outcomes
- Track practice progress

No predefined interview curriculum is imposed. The content is managed by the user.

### 9. Books & Courses

A dedicated environment for managing educational materials and professional development.

**Books**
- Maintain a personal bookshelf
- Track reading progress and current page
- Organize books into chapters
- Add chapter notes
- Extract and save important highlights from PDFs
- Associate books with learning directions
- Support PDF, DOC, and DOCX attachments

**Courses & Certifications**
- Track planned, ongoing, completed, and abandoned programs
- Store course and certification information
- Record providers, URLs, and relevant dates
- Track exam dates and progress
- Store earned credentials and verification links

### 10. Analytics

A lightweight overview of learning activity and progress.

- Overall learning progress
- Progress by learning direction
- Study time statistics
- DSA progress
- Review activity
- Learning activity history

Analytics are intentionally kept simple and focused on useful insights.

### 11. Settings & Notifications

Personal application preferences and configuration.

- Language and date/time preferences
- Dark and light themes
- Sidebar preferences
- Configurable daily study reminder
- Review reminders
- Telegram Bot integration
- Backup and recovery management
- Uploaded file management

### 12. Cyber Security

A dedicated learning direction for organizing cybersecurity knowledge and practice.

It uses the shared learning infrastructure, including topics, notes, resources, study sessions, reviews, and analytics.

---

## Learning Areas

The application provides the following main learning areas:

| Area | Purpose |
|---|---|
| Software Engineering | Full-stack software engineering knowledge and practice |
| AI Engineering | AI engineering concepts, tools, and practical development |
| Cloud & DevOps | Cloud infrastructure, deployment, automation, and operations |
| System Design | Software architecture and scalable system design |
| CS Fundamentals | Core computer science concepts |
| Data Structures & Algorithms | Algorithmic problem-solving and DSA patterns |
| Cyber Security | Security fundamentals and practical knowledge |
| Interview Preparation | Technical interview theory and practice |
| Mathematics | Mathematical foundations for engineering |
| Computational Thinking | Structured problem-solving and analytical reasoning |

The learning areas are designed to work with shared topics, notes, resources, study tracking, and analytics rather than maintaining separate content systems.

---

## Technology Stack

The following technologies define the approved initial engineering direction.

### Frontend

| Technology | Purpose |
|---|---|
| React | User interface |
| TypeScript | Static typing |
| Vite | Development environment and build tooling |
| Redux Toolkit | Application state management |
| RTK Query | API communication and server-state management |
| Zod | Client-side schema validation |
| Vitest | Unit and integration testing |
| React Testing Library | Component testing |
| Playwright | End-to-end testing |

### Backend

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| NestJS | Backend application framework |
| TypeScript | Static typing |
| Prisma ORM | Database access |
| Prisma Migrate | Database schema migrations |
| Zod / DTO validation | Input validation |
| Swagger / OpenAPI | API documentation |
| Structured Logging | Application observability |

### Database & Storage

| Technology | Purpose |
|---|---|
| PostgreSQL | Relational database |
| Cloudflare R2 | Object and file storage |
| S3-compatible API | Storage integration, using the AWS SDK S3 client with the R2 endpoint |

### Infrastructure & DevOps

| Technology | Purpose |
|---|---|
| GitHub | Source control |
| GitHub Actions (free allowance) | CI/CD automation |
| Vercel Hobby or Cloudflare Pages (free tier) | Frontend hosting |
| Vercel Hobby (preferred, under evaluation) | Backend hosting |
| Neon Free | Managed PostgreSQL |
| Cloudflare R2 (free allowance) | User files and backup storage |

The technology stack may evolve as implementation progresses. UI component libraries and other supporting tools will be selected based on compatibility, accessibility, maintenance, and licensing.

---

## Architecture

Learning OS follows a **Modular Monolith** architecture.

The backend is planned as a single NestJS application divided into clearly defined functional modules. Each module is responsible for a specific area of the application while sharing common infrastructure and domain concepts.

### High-Level Architecture

```text
                 Desktop / Mobile Browser
                           |
                           v
                 React + TypeScript
                       (Vite)
                           |
                           v
                    NestJS API
                           |
          +----------------+----------------+
          |                |                |
          v                v                v
     PostgreSQL       Cloudflare R2    External Services
     (Neon)           (Object Storage) (e.g. Telegram)
          |
          v
     Structured Data
```

### Backend Modules

The initial backend module boundaries include:

- Authentication
- Learning Directions & Topics
- Notes, Resources & Tags
- Study Tracking
- Planner
- Reviews & Revision
- Data Structures & Algorithms
- Interview Preparation
- Books & Courses
- Analytics
- Settings & Notifications
- Backup & Recovery
- Activity History

The modular structure is intended to keep business logic separated, testable, and maintainable without introducing unnecessary microservice complexity.

### API Design

The frontend and backend communicate through a documented API.

The current preferred direction is REST API design, with RTK Query on the frontend and Swagger/OpenAPI for API documentation. Final endpoint contracts and implementation details will be established during development.

---

## Data Management

PostgreSQL is the primary source of truth for structured application data.

The database is designed around reusable entities and relationships.

Key principles:

- Learning directions own their topic hierarchies.
- Notes and resources can be associated with multiple directions and topics.
- Tags are reusable across notes and resources.
- Learning sessions preserve actual study activity.
- Review items preserve their history independently of source content.
- Analytics are calculated from existing application data.
- Uploaded file metadata is stored in PostgreSQL, while file contents are stored in object storage.

### File Storage

Cloudflare R2 is the selected initial object-storage provider.

- Private storage buckets
- Backend-only storage access
- Server-generated object keys
- Original filenames stored as metadata
- Authorized short-lived download links or backend-mediated downloads
- Maximum upload size: 25 MB per file
- Supported formats: PDF, DOC, DOCX
- Separate storage boundaries for user documents and backup archives
- No automatic expiration of user-uploaded documents
- Object keys and file metadata stored in PostgreSQL
- Storage and operation usage monitored against the free allowance

The backend will use a storage abstraction over the S3-compatible API to avoid coupling business logic directly to one storage provider.

**Upload method (confirmed):** Vercel Functions accept request bodies of up to 4.5 MB, so files upload directly from the browser to R2 through short-lived presigned URLs issued by the backend. File contents never pass through the backend. The backend then verifies the upload, including ownership, MIME type, extension, and file signature. See the [infrastructure design](docs/architecture/infrastructure-design.md).

---

## Security

Security is a foundational requirement, even though the application is designed for a single user.

### Authentication

- Email and password authentication
- Mandatory TOTP verification on every login
- Microsoft Authenticator as the TOTP application
- RFC 6238-compatible time-based one-time passwords
- QR-code-based authenticator setup
- Single-use recovery codes

Microsoft Authenticator is used for TOTP verification, not Microsoft OAuth login.

### Security Controls

- Argon2id password hashing
- AES-256-GCM encryption for stored TOTP secrets
- Recovery codes stored as secure hashes
- Three consecutive failed login attempts trigger a three-hour account lockout
- Server-side lockout persistence
- CSRF protection for cookie-based authentication
- Secure, HttpOnly, and SameSite cookie settings where applicable
- Backend input validation
- File extension, MIME type, and file signature validation
- Private object storage
- Secrets stored in environment configuration or deployment secret managers
- Audit event retention for 12 months

Sensitive information such as passwords, TOTP secrets, recovery codes, and private document contents must never be written to application logs.

---

## Backup & Recovery

The application includes a backup and recovery strategy for both structured data and uploaded files.

### Backup Policy

| Backup Type | Schedule | Retention |
|---|---|---:|
| Daily | Every day at 02:00 | 30 days |
| Monthly | Monthly | 12 months |

Backups include:

- PostgreSQL database backup
- Uploaded files archive

Both archives must be created and verified for a backup to be considered successful.

Additional requirements:

- Store backup archives in Cloudflare R2
- Keep user documents and backup archives separated
- Verify backup integrity using checksums
- Record backup history and status
- Detect failed backups
- Perform one catch-up backup after backend downtime rather than generating backups for every missed day

The backup and recovery process must restore database records and associated files to the same recovery point.

Database backups are independent of Neon: its managed recovery must not be the only way to restore data. The retention above is not reduced without Product Owner approval.

A proposal, awaiting approval, keeps each unchanged file once instead of storing a full file archive in every backup. See the [infrastructure design](docs/architecture/infrastructure-design.md) for the storage calculation, the proposed scheduling, and what is still open.

---

## Deployment

The initial hosting direction is:

| Component | Provider |
|---|---|
| Frontend | Vercel Hobby or Cloudflare Pages (free tier), not yet chosen |
| Backend | Vercel Hobby, preferred if compatible with NestJS requirements and serverless limits |
| Database | Neon PostgreSQL Free |
| Object Storage | Cloudflare R2 (free allowance) |
| Source Control | GitHub |
| CI/CD | GitHub Actions (free allowance) |

The backend should stay provider-independent where possible. It must not depend on a continuously running process: the study timer is calculated from stored timestamps.

### Deployment Flow

```text
Developer
    |
    v
 GitHub Repository
    |
    v
 GitHub Actions
    |
    +--------------------+
    |                    |
    v                    v
Vercel or             Vercel Functions
Cloudflare Pages      (NestJS API)
(React + Vite)           |
                  +------+------+
                  |             |
                  v             v
                Neon        Cloudflare R2
            (PostgreSQL)   (Files & Backups)
```

The application must be accessible from both desktop and mobile devices without depending on the user's personal computer being powered on.

### Cost Policy

The target is **$0 monthly infrastructure cost for the initial MVP**, where technically feasible.

- Prefer free tiers and monitor quotas and usage.
- Free tiers are not unlimited and do not guarantee permanent or production-grade availability.
- No automatic paid upgrades.
- Any paid service requires the Product Owner's explicit approval first.

### Open Technical Questions

These must be resolved before the hosting choice is final. Provider limits were checked on 8 and 9 December 2026 and can change. The full design, with confirmed decisions separated from proposals, is in the [infrastructure design](docs/architecture/infrastructure-design.md).

| Topic | Status |
|---|---|
| NestJS on Vercel | Supported by Vercel, but this project's setup has not been trial-deployed. |
| Daily reminder and 02:00 backup | Vercel Hobby cron is not exact. An external scheduler, proposed as a Cloudflare Worker, must be tested for timing. |
| Backup storage | A full file archive in every backup limits user files to about 220 MB within R2's free 10 GB. Storing each unchanged file once, proposed, allows about 4.5 GB. Needs approval. |
| Login cookies | Proxying the API under the frontend's address with Vercel Rewrites is proposed. Cookie handling through the proxy is undocumented and must be tested. |
| Time zone | The zone for the 02:00 backup and the reminder is not specified. |
| Free-tier limits | Neon allows 1 GB of storage and 100 compute-hours a month, so the database must not be polled. R2 bills usage above its allowance. |

---

## Getting Started

Prerequisites: Node.js 24 and a PostgreSQL 15+ database (a Neon free project works).

```bash
# Backend
cd backend
npm ci
cp .env.example .env          # set DATABASE_URL and DIRECT_DATABASE_URL
npm run prisma:migrate:deploy
npm run start:dev             # http://localhost:3000

# Frontend (second terminal)
cd frontend
npm ci
npm run dev                   # http://localhost:5173
```

Each package has its own README with the full list of scripts:
[`backend/README.md`](backend/README.md) and [`frontend/README.md`](frontend/README.md).
Continuous integration (`.github/workflows/ci.yml`) lints, tests and builds both
packages and applies the migrations to an empty PostgreSQL on every pull request.

---

## Project Structure

The repository is organized to keep frontend, backend, and project documentation separated.

```text
Learning-OS/
│
├── docs/
│   ├── SRS.md
│   └── architecture/
│
├── frontend/
│   ├── public/
│   ├── .env.example
│   └── src/
│       ├── app/
│       ├── components/
│       ├── features/
│       ├── hooks/
│       ├── services/
│       ├── store/
│       ├── styles/
│       └── types/
│
├── backend/
│   ├── prisma/          # schema and migrations
│   ├── .env.example
│   └── src/
│       ├── modules/
│       ├── common/
│       ├── config/
│       └── database/
│
├── .github/
│   └── workflows/
│
├── .gitignore
└── README.md
```

This is the intended high-level structure. Actual folders and module boundaries will be introduced incrementally as the application is implemented.

---

## Development Roadmap

Development is planned in phases to keep the project testable and deliver functionality incrementally.

| Phase | Focus | Main Outcomes |
|---|---|---|
| 1 | Project Foundation | Repository setup, frontend/backend initialization, environment configuration, development tooling |
| 2 | Core Backend | Database schema, migrations, core modules, validation, error handling |
| 3 | Core Frontend | Application shell, navigation, dashboard structure, themes, responsive layout |
| 4 | Core Learning Features | Learning directions, topics, notes, resources, tags, file management |
| 5 | Learning Workflow | Study timer, session history, weekly planner, reviews |
| 6 | Specialized Modules | DSA, Interview Preparation, Books & Courses |
| 7 | Supporting Modules | System Design, CS Fundamentals, Cyber Security, Mathematics, Computational Thinking |
| 8 | Analytics & Operations | Analytics, notifications, backup and recovery, deployment hardening |

Authentication and security controls will be introduced before protected application functionality is exposed.

Each phase should include appropriate tests, validation, and review before moving to the next major milestone.

---

## Requirements and Documentation

The Software Requirements Specification is maintained in the `docs/` directory.

It defines:

- Product vision and scope
- Functional requirements
- Core data model
- Module-specific requirements
- Authentication and security requirements
- UI/UX requirements
- Backup and recovery policy
- Architecture and technical decisions
- Acceptance criteria
- Development roadmap

See [`docs/SRS.md`](docs/SRS.md) for the consolidated requirements.

Hosting, storage, backup, and scheduling design is in [`docs/architecture/infrastructure-design.md`](docs/architecture/infrastructure-design.md). It includes the free-tier feasibility assessment. The proposed API prefix and proxy agreement is in [`docs/architecture/api-routing.md`](docs/architecture/api-routing.md).

Other implementation-specific documentation and architecture decisions will be added as the project evolves.

---

## Project Scope

Learning OS is a personal application designed for one primary user.

The MVP does not include:

- Multi-user accounts or team collaboration
- Public profiles or social features
- Subscription and billing functionality
- General-purpose To-Do or one-time task management
- AI-powered mock interviews or voice interviews
- Embedded DSA code editor or automatic solution checking
- Mandatory synchronization with external learning platforms
- Complex analytics or predictive learning recommendations

The focus is on building a reliable, maintainable personal learning environment rather than introducing unnecessary product complexity.

---

## Project Status

<sub>Current status: Initial development / Project Foundation.</sub>

The product scope and major architectural direction have been defined. Implementation is being developed incrementally according to the requirements and roadmap.

Planned functionality should not be considered implemented until it is available, tested, and documented in the application.

---

## License

License: To be determined.

