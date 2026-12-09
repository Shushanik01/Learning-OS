LEARNING OS

Software Requirements Specification

Տեխնիկական առաջադրանք / SRS

Version 1.0 --- Consolidated Draft Status: Product scope consolidated;
selected implementation details remain open

# Փաստաթղթի կառավարում

  Դաշտ                      Արժեք
  ------------------------- -------------------------------------------
  Ապրանքի անվանում          Learning OS
  Փաստաթղթի տեսակ           Software Requirements Specification (SRS)
  Տարբերակ                  1.0 --- Consolidated Draft
  Նպատակային կիրառություն   Անձնական ուսումնական կառավարման համակարգ
  Frontend                  React + TypeScript + Vite
  Backend                   NestJS + TypeScript
  Database                  PostgreSQL
  File Storage              Cloudflare R2
  Architecture              Modular Monolith

Կարգավիճակի նշումներ. «Հաստատված» նշանակում է՝ արտադրանքի պահանջը
հաստատվել է։ «Տեխնիկական առաջարկ» նշանակում է՝ լուծումը նախագծային
առաջարկ է և կարող է ճշգրտվել իրականացման ընթացքում։ «Բաց հարց» նշանակում
է՝ որոշումը դեռ չի կայացվել։

# 1. Ապրանքի նկարագրություն

## 1.1 Տեսլական և նպատակ

Learning OS-ը մեկ օգտատիրոջ համար նախատեսված անձնական ուսումնական
համակարգ է։ Այն կենտրոնացնում է ուսումնական ուղղությունները, թեմաները,
ուսումնական նյութերը, գրառումները, ժամանակի հաշվառումը, կրկնությունը,
DSA-ի և հարցազրույցների նախապատրաստումը, գրքերը, դասընթացները և
առաջընթացի վերլուծությունը։

Համակարգը սովորելու և մասնագիտական աճը հետևելու գործիք է, ոչ թե
ընդհանուր To-Do հավելված։

## 1.2 Օգտատերերի շրջանակ

-   MVP-ն նախատեսված է մեկ հիմնական օգտատիրոջ համար։
-   Multi-user, team collaboration, public profiles, roles/permissions և
    subscription functionality չեն մտնում MVP-ի scope։

## 1.3 Հիմնական բաժիններ

1.  Dashboard
2.  Software Engineering
3.  AI Engineering
4.  Cloud & DevOps
5.  System Design
6.  CS Fundamentals
7.  Data Structures & Algorithms
8.  Interview Preparation
9.  Books & Courses
10. Planner
11. Reviews & Revision
12. Mathematics
13. Computational Thinking
14. Analytics
15. Settings

## 1.4 Scope-ից դուրս

-   Ընդհանուր One-time Task Management և To-Do ֆունկցիոնալություն։
-   Portfolio Ideas և Knowledge Vault բաժիններ։
-   AI Mock Interview և Voice Interview։
-   Embedded Code Editor և DSA խնդիրների ավտոմատ լուծում/ստուգում։
-   Պարտադիր արտաքին հարթակների sync։
-   Ընտրովի բաժինների Export/Import։
-   Danger Zone կամ ամբողջ տվյալների ջնջման առանձին ֆունկցիա։

# 2. Տեխնիկական ճարտարապետություն

  Շերտ           Տեխնոլոգիա / մոտեցում
  -------------- -------------------------
  Frontend       React, TypeScript, Vite
  Backend        NestJS, TypeScript
  Database       PostgreSQL
  File Storage   Cloudflare R2
  Architecture   Modular Monolith

Backend-ը մեկ NestJS application է՝ սահմանված ֆունկցիոնալ մոդուլներով։
Մոդուլների ներքին կառուցվածքը և վերջնական boundaries-ը կարող են ճշգրտվել
implementation-ի ընթացքում։

## 2.1 Նախնական backend modules

-   Core / Learning Directions / Topics
-   Notes / Resources / Tags
-   Planner / Study Tracking
-   Reviews & Revision
-   DSA
-   Interview Preparation
-   Books & Courses
-   Analytics
-   Authentication
-   Settings / Notifications
-   Backup
-   Activity History

## 2.2 Տվյալների պահպանման սկզբունքներ

-   PostgreSQL-ը համակարգի structured data-ի հիմնական աղբյուրն է։
-   Ֆայլերը պահվում են Cloudflare R2-ում, իսկ Database-ում պահվում են
    metadata-ն և object key-ը։
-   Analytics-ը հաշվարկվում է առկա տվյալներից. առանձին analytics tables
    MVP-ում չեն նախատեսվում։
-   Արտաքին ծառայությունների գաղտնիքները չեն պահվում frontend-ում կամ
    սովորական settings table-ում։

# 3. Core Data Model

## 3.1 Learning Directions

  Column        Type           Պահանջ / կանոն
  ------------- -------------- -----------------------------
  id            UUID           PK
  name          VARCHAR(150)   NOT NULL, UNIQUE
  description   TEXT           NULL
  color         VARCHAR(7)     NULL; HEX validation
  status        ENUM/VARCHAR   ACTIVE / COMPLETED / PAUSED
  created_at    TIMESTAMPTZ    NOT NULL
  updated_at    TIMESTAMPTZ    NOT NULL

## 3.2 Topics

  -----------------------------------------------------------------------
  Column                  Type                    Պահանջ / կանոն
  ----------------------- ----------------------- -----------------------
  id                      UUID                    PK

  direction_id            UUID                    NOT NULL, FK →
                                                  learning_directions

  parent_topic_id         UUID                    NULL, self-FK

  name                    VARCHAR(200)            NOT NULL

  description             TEXT                    NULL

  difficulty              ENUM/VARCHAR            BEGINNER / INTERMEDIATE
                                                  / ADVANCED; nullable

  status                  ENUM/VARCHAR            NOT_STARTED /
                                                  IN_PROGRESS / COMPLETED
                                                  / PAUSED

  sort_order              INTEGER                 NOT NULL, default 0

  created_at / updated_at TIMESTAMPTZ             NOT NULL
  -----------------------------------------------------------------------

-   Topic-ը պարտադիր պատկանում է մեկ Learning Direction-ի։
-   Ծնող և երեխա Topic-ները պետք է պատկանեն նույն Direction-ին։
-   Չի թույլատրվում self-parent կամ hierarchy cycle։
-   Միևնույն parent-ի ներքո նույն անունով sibling Topic-ներ չեն
    թույլատրվում։
-   Առաջարկվող composite FK՝ UNIQUE(id, direction_id) և FOREIGN
    KEY(parent_topic_id, direction_id) → topics(id, direction_id)։
-   Cycle prevention-ը պահանջում է transaction-safe backend validation
    կամ database trigger։

## 3.3 Notes

  -----------------------------------------------------------------------
  Column                  Type                    Պահանջ / կանոն
  ----------------------- ----------------------- -----------------------
  id                      UUID                    PK

  title                   VARCHAR(250)            NOT NULL

  content                 TEXT                    NULL

  note_type               ENUM/VARCHAR            GENERAL / TECHNICAL /
                                                  INTERVIEW /
                                                  LEARNING_SUMMARY /
                                                  OTHER

  content_format          ENUM/VARCHAR            MARKDOWN / PLAIN_TEXT

  created_at / updated_at TIMESTAMPTZ             NOT NULL
  -----------------------------------------------------------------------

Note-ը կարող է ստեղծվել առանց Direction-ի կամ Topic-ի և կարող է կապվել
բազմաթիվ Direction-ների ու Topics-ի հետ։

## 3.4 Resources

  -----------------------------------------------------------------------
  Column                  Type                    Պահանջ / կանոն
  ----------------------- ----------------------- -----------------------
  id                      UUID                    PK

  title                   VARCHAR(250)            NOT NULL

  url                     TEXT                    NULL

  resource_type           ENUM/VARCHAR            ARTICLE / VIDEO /
                                                  DOCUMENT / WEBSITE /
                                                  REPOSITORY / OTHER

  description             TEXT                    NULL

  created_at / updated_at TIMESTAMPTZ             NOT NULL
  -----------------------------------------------------------------------

Resource-ը կարող է գոյություն ունենալ առանց Direction-ի կամ Topic-ի։
URL-ի validation-ը կատարվում է backend-ում։

## 3.5 Tags և կապերի աղյուսակներ

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր / PK
  ----------------------------------- -----------------------------------
  tags                                id UUID PK, name VARCHAR(100) NOT
                                      NULL, color VARCHAR(7) NULL,
                                      created_at

  note_topics                         note_id FK, topic_id FK,
                                      created_at; PK(note_id, topic_id)

  note_directions                     note_id FK, direction_id FK,
                                      created_at; PK(note_id,
                                      direction_id)

  resource_topics                     resource_id FK, topic_id FK,
                                      created_at; PK(resource_id,
                                      topic_id)

  resource_directions                 resource_id FK, direction_id FK,
                                      created_at; PK(resource_id,
                                      direction_id)

  note_tags                           note_id FK, tag_id FK, created_at;
                                      PK(note_id, tag_id)

  resource_tags                       resource_id FK, tag_id FK,
                                      created_at; PK(resource_id, tag_id)
  -----------------------------------------------------------------------

Tag անունները պետք է լինեն case-insensitive unique. PostgreSQL-ում
կարելի է կիրառել UNIQUE INDEX ON lower(name)։ Եթե Note կամ Resource-ը
կապված է Direction-ների հետ, նրա Topic-ները պետք է պատկանեն այդ
Direction-ներից առնվազն մեկին։

## 3.6 File metadata

### note_files

  Column         Type
  -------------- --------------------
  id             UUID PK
  note_id        UUID FK, NOT NULL
  file_name      VARCHAR(255)
  storage_name   VARCHAR(255)
  file_path      TEXT
  mime_type      VARCHAR(150)
  file_size      BIGINT
  checksum       VARCHAR(128), NULL
  uploaded_at    TIMESTAMPTZ

### resource_files

  Column         Type
  -------------- --------------------
  id             UUID PK
  resource_id    UUID FK, NOT NULL
  file_name      VARCHAR(255)
  storage_name   VARCHAR(255)
  file_path      TEXT
  mime_type      VARCHAR(150)
  file_size      BIGINT
  checksum       VARCHAR(128), NULL
  uploaded_at    TIMESTAMPTZ

Ֆայլի ֆիզիկական ջնջումը և Database record-ի փոփոխությունը պետք է
իրականացվեն managed deletion workflow-ով՝ retry/error handling-ով։

# 4. Planner & Study Tracking

## 4.1 Weekly Planner

Շաբաթական պլանը կամընտիր է։ Յուրաքանչյուր շաբաթ ունի առանձին պլան, որը
կարելի է ստեղծել կամ փոփոխել ցանկացած պահի։ Նոր շաբաթը նախորդ շաբաթից
ավտոմատ չի պատճենում տվյալները։ Նախորդ շաբաթների պլանները պահպանվում են
պատմության համար։ Copy Previous Week ֆունկցիա չի նախատեսվում։

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր / սահմանափակումներ
  ----------------------------------- -----------------------------------
  weekly_schedules                    id UUID PK; week_start_date DATE
                                      NOT NULL UNIQUE; week_end_date DATE
                                      NOT NULL; created_at; updated_at

  schedule_occurrences                id UUID PK; weekly_schedule_id FK;
                                      scheduled_date DATE; direction_id
                                      FK; topic_id nullable FK; title
                                      nullable; planned_duration_minutes
                                      INTEGER; planned_time TIME
                                      nullable; status PLANNED/CANCELLED;
                                      timestamps
  -----------------------------------------------------------------------

-   Շաբաթը երկուշաբթիից կիրակի է։
-   week_end_date = week_start_date + 6 days։
-   scheduled_date-ը պետք է գտնվի համապատասխան շաբաթվա սահմաններում։
-   Topic-ը, եթե նշված է, պետք է պատկանի նույն Direction-ին։
-   planned_duration_minutes-ը պետք է լինի դրական։
-   Ավարտված լինելը որոշվում է կապված իրական sessions-ից, ոչ թե առանձին
    COMPLETED status-ից։

## 4.2 Learning Sessions

  Column                    Type           Պահանջ
  ------------------------- -------------- -----------------------
  id                        UUID           PK
  direction_id              UUID           FK, NOT NULL
  topic_id                  UUID           FK, NULL
  session_type              VARCHAR(20)    TIMER / MANUAL
  title                     VARCHAR(200)   NULL
  started_at                TIMESTAMPTZ    NOT NULL
  ended_at                  TIMESTAMPTZ    NULL
  duration_seconds          BIGINT         NULL; active duration
  notes                     TEXT           NULL
  created_at / updated_at   TIMESTAMPTZ    NOT NULL

Յուրաքանչյուր Session պարտադիր կապված է Direction-ի հետ։ Topic-ը
optional է, բայց եթե լրացված է, պետք է պատկանի նույն Direction-ին։
Manual Session Logging-ը պահպանում է ձեռքով մուտքագրված ուսումնական
ժամանակը։

## 4.3 Learning Session Pauses

  Column       Type          Պահանջ
  ------------ ------------- --------------
  id           UUID          PK
  session_id   UUID          FK, NOT NULL
  paused_at    TIMESTAMPTZ   NOT NULL
  resumed_at   TIMESTAMPTZ   NULL

-   Մեկ Session-ը կարող է ունենալ բազմաթիվ Pause records։
-   Յուրաքանչյուր Session-ի համար կարող է լինել առավելագույնը մեկ բաց
    Pause։
-   resumed_at-ը չի կարող ավելի վաղ լինել paused_at-ից։
-   Stop-ի ժամանակ բաց Pause-ը պետք է փակվի։
-   Partial unique index՝ մեկ բաց Pause per session։

## 4.4 Session ↔ Schedule կապ

  Column                       Type     Պահանջ
  ---------------------------- -------- --------------------
  session_id                   UUID     PK part, FK
  occurrence_id                UUID     PK part, FK
  allocated_duration_seconds   BIGINT   NOT NULL, positive

Մեկ իրական Session-ը կարող է կապվել մեկ կամ մի քանի պլանավորված բլոկների
հետ։ Բաշխված ժամանակների գումարը չի կարող գերազանցել Session-ի իրական
ակտիվ տևողությունը։ Այս կանոնը պետք է ստուգվի transaction-ի ընթացքում։

## 4.5 Timer persistence

-   Start-ը ստեղծում է Session և պահպանում started_at-ը։
-   Pause-ը ստեղծում է Pause record։ Resume-ը փակում է բաց Pause-ը։
    Stop-ը փակում է Session-ը և հաշվարկում ակտիվ տևողությունը՝ հանելով
    Pause intervals-ը։
-   Browser-ի փակվելը կամ համակարգչի անջատվելը Timer-ը չի դադարեցնում։
    Վերադառնալիս ընթացիկ Session-ը վերակառուցվում է Database-ի
    timestamp-երից։
-   Timer-ի հաշվարկը չպետք է կախված լինի browser setInterval-ից.
    setInterval-ը կարող է թարմացնել միայն UI ցուցադրումը։
-   Առանձին active_timer աղյուսակ չի նախատեսվում։
-   Միաժամանակ մեկ ակտիվ Timer ունենալու սահմանափակումը դեռ բաց բիզնես
    որոշում է և չպետք է ենթադրվի։

# 5. Reviews & Revision

Review Item-ները կարող են ավելացվել ձեռքով կամ ստեղծվել Learning
Session-ից, Interview Theory-ից, DSA Problem-ից կամ Book Highlight-ից։
Overdue item-ները մնում են queue-ում մինչև ավարտվելը։

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- -----------------------------------
  review_items                        id UUID PK; title VARCHAR(250);
                                      content TEXT nullable; source_type;
                                      source_learning_session_id nullable
                                      FK; source_interview_theory_id
                                      nullable FK; source_dsa_problem_id
                                      nullable FK;
                                      source_book_highlight_id nullable
                                      FK; scheduled_date DATE; status
                                      ACTIVE/COMPLETED/ARCHIVED;
                                      timestamps

  review_logs                         id UUID PK; review_item_id FK;
                                      rating; reviewed_at TIMESTAMPTZ;
                                      previous_scheduled_date DATE;
                                      next_scheduled_date DATE; notes
                                      TEXT nullable
  -----------------------------------------------------------------------

  Rating   Հաջորդ կրկնությունը
  -------- ---------------------
  AGAIN    1 օր
  HARD     10 օր
  GOOD     30 օր
  EASY     90 օր

-   source_type՝ MANUAL / LEARNING_SESSION / INTERVIEW_THEORY /
    DSA_PROBLEM / BOOK_HIGHLIGHT։
-   Manual source-ի դեպքում source FK-ները NULL են։ Մնացած դեպքերում
    պետք է լրացված լինի ճիշտ մեկ համապատասխան source FK։
-   Status՝ ACTIVE / COMPLETED / ARCHIVED։ Upcoming, Due Today և Overdue
    ցուցադրումները հաշվարկվում են scheduled_date-ից։
-   Յուրաքանչյուր վերանայման գործողություն ստեղծում է Review Log՝
    պահելով հին և հաջորդ ամսաթվերը։
-   Review history ունեցող item-ի ջնջումը պետք է սահմանափակվի կամ
    իրականացվի archive-ով։

# 6. Data Structures & Algorithms

DSA-ն կառուցվում է Pattern-first սկզբունքով։ Մեկ Problem-ը կարող է
պատկանել մի քանի Pattern-ի։ Progress-ը հաշվարկվում է եզակի խնդիրներով՝
կրկնակի հաշվարկը բացառելով։

  ----------------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- ----------------------------------------
  dsa_patterns                        id UUID PK; topic_id UUID FK UNIQUE;
                                      name VARCHAR(150); description TEXT
                                      nullable; sort_order INTEGER; timestamps

  dsa_problems                        id UUID PK; title VARCHAR(250);
                                      description TEXT nullable; difficulty
                                      EASY/MEDIUM/HARD; status
                                      NOT_STARTED/IN_PROGRESS/SOLVED/REVIEW;
                                      platform nullable; problem_url nullable;
                                      solution_url nullable; timestamps

  dsa_pattern_problems                pattern_id UUID FK; problem_id UUID FK;
                                      is_primary BOOLEAN; sort_order INTEGER;
                                      composite PK(pattern_id, problem_id)

  dsa_problem_attempts                id UUID PK; problem_id FK; result
                                      FAILED/SOLVED; time_spent_seconds BIGINT
                                      nullable; approach_notes TEXT; mistakes
                                      TEXT; solution_notes TEXT; attempted_at
                                      TIMESTAMPTZ
  ----------------------------------------------------------------------------

Pattern-ների նախնական օրինակներ՝ Arrays & Hashing, Two Pointers, Sliding
Window, Binary Search, Stack, Linked List, Trees, Heap/Priority Queue,
Backtracking, Graphs, Dynamic Programming, Greedy, Intervals, Tries։
Ցանկը վերջնական փակ ցանկ չէ։

-   Problem-ի յուրաքանչյուր փորձ պահվում է որպես առանձին Attempt։
-   Նոր Attempt-ի արդյունքում Problem-ի ընթացիկ status-ը թարմացվում է
    transaction-ի ներսում։
-   REVIEW-ը նշանակում է նախկինում լուծված, բայց կրկնության կարիք
    ունեցող խնդիր։
-   Analytics-ը ներառում է overall/per-pattern progress, difficulty
    distribution, attempts, success rate, time spent և pattern
    performance։
-   Embedded editor, auto-check և պարտադիր platform sync չեն
    նախատեսվում։

# 7. Interview Preparation

## 7.1 Theory

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- -----------------------------------
  interview_theory_items              id UUID PK; title VARCHAR(250);
                                      content TEXT nullable; notes TEXT
                                      nullable; difficulty
                                      BEGINNER/INTERMEDIATE/ADVANCED;
                                      status
                                      NOT_STARTED/LEARNING/MASTERED;
                                      timestamps

  interview_theory_directions         theory_item_id FK; direction_id FK;
                                      composite PK

  interview_theory_topics             theory_item_id FK; topic_id FK;
                                      composite PK
  -----------------------------------------------------------------------

Theory նյութերը user-curated են, կարող են կապվել մի քանի
Direction/Topic-ի հետ և ներառվել ընդհանուր Reviews համակարգում։ Նախապես
լրացված պարտադիր curriculum չի նախատեսվում։

## 7.2 Practice

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- -----------------------------------
  interview_practice_items            id UUID PK; title VARCHAR(250);
                                      description TEXT nullable; status;
                                      timestamps

  practice_tasks                      id UUID PK; title VARCHAR(250);
                                      description TEXT nullable;
                                      difficulty; created_at

  interview_practice_tasks            practice_item_id FK;
                                      practice_task_id FK; composite PK

  interview_practice_dsa_problems     practice_item_id FK; dsa_problem_id
                                      FK; composite PK

  interview_practice_topics           practice_item_id FK; topic_id FK;
                                      composite PK

  interview_practice_attempts         id UUID PK; practice_item_id FK;
                                      attempted_at; result; notes
                                      nullable; time_spent_seconds
                                      nullable
  -----------------------------------------------------------------------

practice_tasks-ը վերաբերում է միայն Interview Practice վարժություններին
և չի հանդիսանում ընդհանուր Planner Task Management։ AI Mock Interview և
Voice Interview-ը MVP-ից դուրս են։

# 8. Books & Courses

## 8.1 Books

  ------------------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- ------------------------------------------
  books                               id UUID PK; title VARCHAR(250); author
                                      nullable; description nullable; purpose
                                      GENERAL/INTERVIEW_PREPARATION/REFERENCE;
                                      direction_id nullable FK; total_pages
                                      nullable; current_page default 0; status;
                                      timestamps

  book_chapters                       id UUID PK; book_id FK; title;
                                      chapter_number; start_page nullable;
                                      end_page nullable; status; sort_order

  book_notes                          id UUID PK; book_id FK; chapter_id
                                      nullable FK; title; content; timestamps

  book_highlights                     id UUID PK; book_id FK; chapter_id
                                      nullable FK; selected_text; user_notes
                                      nullable; page_number nullable;
                                      source_type
                                      MANUAL/IMAGE_OCR/PDF_EXTRACTION;
                                      created_at

  book_files                          id UUID PK; book_id FK; file_name;
                                      storage_name; file_path; mime_type;
                                      file_size BIGINT; uploaded_at
  ------------------------------------------------------------------------------

-   Book progress-ը հաշվարկվում է current_page / total_pages-ից։
-   PDF-ի համար նախատեսվում է Select & Extract → Edit → Save as
    Highlight workflow։
-   Scanned/image-only PDF-ների համար նախատեսվում է OCR։
-   Ամբողջ գրքի տեքստը չի պահվում. պահպանվում են ընտրված հատվածները և
    user notes-ը։

## 8.2 Courses & Certifications

  ------------------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր
  ----------------------------------- ------------------------------------------
  learning_programs                   id UUID PK; title; provider nullable;
                                      program_type COURSE/CERTIFICATION; url
                                      nullable; description nullable; status
                                      PLANNED/IN_PROGRESS/COMPLETED/ABANDONED;
                                      progress NUMERIC(5,2); start_date
                                      nullable; completion_date nullable;
                                      exam_date nullable; notes nullable;
                                      direction_id nullable FK; timestamps

  program_credentials                 id UUID PK; program_id FK;
                                      credential_name; issuer nullable;
                                      issue_date nullable; credential_id
                                      nullable; verification_url nullable;
                                      file_path nullable; created_at
  ------------------------------------------------------------------------------

Մեկ Learning Program-ը կարող է ունենալ զրո կամ բազմաթիվ Credentials։

# 9. Ուսումնական Roadmaps

## 9.1 Software Engineering, AI Engineering, Cloud & DevOps

Սրանք ներկայացվում են որպես Learning Directions։ Topics, Notes,
Resources, Tags և Learning Sessions-ի ընդհանուր մոդելներն են
օգտագործվում։

## 9.2 System Design

Առանձին տվյալների մոդել չի պահանջվում։ Օգտատերը ինքն է ստեղծում
Topics-ը։ Technologies-ը կարող են ներկայացվել Tags-երով։

## 9.3 CS Fundamentals

1.  Computer Architecture & Organization
2.  Operating Systems
3.  Computer Networking
4.  Memory Management & Computer Memory
5.  Concurrency, Parallelism & Synchronization
6.  Programming Languages, Paradigms & Language Internals
7.  Data Structures, Algorithms & Computational Complexity --- Theory
8.  Distributed Computing Fundamentals
9.  Computer Security & Cryptography Fundamentals Roadmap-ի
    մակարդակները՝ Foundation, Intermediate, Advanced,
    Advanced/Senior-level։ Ենթաթեմաները խմբագրելի են։

## 9.4 Mathematics

1.  Arithmetic & Number Systems
2.  Algebra
3.  Functions & Graphs
4.  Discrete Mathematics
5.  Probability
6.  Statistics & Data Analysis
7.  Linear Algebra
8.  Calculus
9.  Optimization & Numerical Methods Ուղղություններն ունեն նախապես
    կազմված, բայց խմբագրելի ենթաթեմաներ։

## 9.5 Computational Thinking

1.  Problem-Solving Fundamentals
2.  Abstraction & Modeling
3.  Pattern Recognition
4.  Algorithmic Thinking
5.  Data & State Reasoning
6.  Logical Reasoning & Decision-Making
7.  Complexity & Trade-off Thinking
8.  Debugging & Analytical Thinking
9.  Advanced Problem-Solving
10. Computational Thinking in Backend Engineering Roadmap-ի
    մակարդակները՝ Foundation, Intermediate, Advanced,
    Advanced/Senior-level։ Ենթաթեմաները խմբագրելի են։

# 10. Analytics

-   Overall Progress։
-   Study Time՝ daily, weekly, monthly, all time։
-   Progress by Direction։
-   Topic Progress։
-   DSA Analytics՝ overall/per-pattern progress, solved/unsolved,
    difficulty distribution, attempts, success rate և time spent։
-   Learning Consistency։
-   Weekly Plan vs Actual։ Analytics-ը հաշվարկվում է PostgreSQL
    aggregation-ներով և backend services-ով։ MVP-ում analytics-ի համար
    առանձին tables չեն նախատեսվում։

# 11. Dashboard

1.  Your Learning Journey
2.  Future Professional Identity
3.  Bible Verse
4.  Overall Statistics
5.  Today's Focus
6.  Weekly Progress
7.  Active Learning Paths
8.  Quick Actions
9.  Recent Activity Future Professional Identity՝ Full-Stack Software
    Engineer \| AI Engineer \| Cloud & DevOps։ Bible Verse-ը user-added
    և editable է. random auto-generated verse չի նախատեսվում։

Quick Actions՝ Log Learning Session, Add DSA Problem, Create Note։ Add
Learning Task-ը հանված է։ Upcoming Tasks & Deadlines-ը ամբողջությամբ
հեռացված է։

Recent Activity-ում ցուցադրվում են վերջին 5--10 իրական
գործողությունները՝ նորագույնից հինը։

# 12. Authentication & Security

Հաստատված է Microsoft Authenticator հավելվածով TOTP-based 2FA՝ 6-նիշանոց
կոդով։ Սա Microsoft Account sign-in չէ. Authenticator-ը օգտագործվում է
որպես TOTP code generator։

  -----------------------------------------------------------------------
  Աղյուսակ                            Դաշտեր / պահանջներ
  ----------------------------------- -----------------------------------
  app_users                           id UUID PK; email VARCHAR(255)
                                      UNIQUE; password_hash TEXT
                                      nullable; created_at; updated_at

  user_totp_settings                  id UUID PK; user_id UUID FK UNIQUE;
                                      encrypted_secret TEXT; is_enabled
                                      BOOLEAN; confirmed_at nullable;
                                      timestamps

  totp_recovery_codes                 id UUID PK; user_id UUID FK;
                                      code_hash TEXT; used_at nullable;
                                      created_at
  -----------------------------------------------------------------------

-   TOTP՝ RFC 6238։
-   Կոդ՝ 6 նիշ, 30 վայրկյան ժամանակային քայլ։
-   Կապակցումը՝ QR code scan և setup-ի ժամանակ առաջին կոդի հաստատում։
-   TOTP secret-ը կոդավորված է պահվում backend-ում։
-   Recovery codes-ը պահվում են hash-ված և կարող են օգտագործվել մեկ
    անգամ։
-   Պետք է կիրառվի rate limiting և փոքր clock-skew tolerance։
-   TOTP-ի հիմնական login մեթոդը և password/email-ի անհրաժեշտությունը
    դեռ որոշված չեն։ password_hash-ը վերջնական պարտադիր դաշտ չէ։

# 13. Settings

  -----------------------------------------------------------------------
  Բաժին                               Պահանջներ
  ----------------------------------- -----------------------------------
  General                             Language, Date Format, Time Format,
                                      First Day of Week

  Appearance                          Dark/Light Theme, Manual/System
                                      preference, Sidebar state

  Notifications                       Telegram Bot Integration, Study
                                      Reminders, Review Reminders, Weekly
                                      Summary

  Backup & Recovery                   Backup History, Manual Backup,
                                      Restore, Verification, Retention

  Data Management                     Full Backup, Full Restore, Storage
                                      Usage, Uploaded Files Management
  -----------------------------------------------------------------------

Միայն ամբողջական Backup/Restore է նախատեսվում. ընտրովի section
export/import չկա։ Danger Zone և տվյալների ամբողջական ջնջման ֆունկցիա
չկա։ Telegram Bot Token-ը պահվում է backend environment variables-ում։

Կարգավորումների պահպանման համար առաջարկվում է app_settings աղյուսակ՝ id
UUID PK, setting_key VARCHAR(100) UNIQUE, setting_value JSONB,
updated_at TIMESTAMPTZ։

# 14. Backup & Recovery

  -----------------------------------------------------------------------
  Պարամետր                            Պահանջ
  ----------------------------------- -----------------------------------
  Backup contents                     PostgreSQL dump + վերբեռնված
                                      ֆայլերի archive

  Daily retention                     30 օր

  Monthly retention                   12 ամիս

  Database backup                     pg_dump (տեխնիկական առաջարկ)

  Files backup                        Archive, օրինակ՝ tar.gz (տեխնիկական
                                      առաջարկ)

  Verification                        Checksums և backup integrity
                                      verification

  Success condition                   Database և Files backup-ները
                                      երկուսն էլ ստեղծված ու ստուգված են

  Missed schedule                     Startup catch-up՝ բաց թողնված
                                      backup-ը ստուգելու համար

  Restore                             Նախ փորձարկել առանձին միջավայրում,
                                      հետո միայն փոխարինել հիմնական
                                      տվյալները
  -----------------------------------------------------------------------

backup_history աղյուսակ՝ id UUID PK; backup_type DAILY/MONTHLY; status
RUNNING/SUCCESS/FAILED; database_backup_path; files_backup_path;
database_checksum; files_checksum; started_at; completed_at;
error_message։

Backup archive-ները պահվում են Cloudflare R2-ում՝ user files-ից
առանձնացված։ Neon-ի recovery-ն չպետք է լինի միակ վերականգնման միջոցը։
Արտաքին կրիչի առանձին պատճենը խորհուրդ է տրվում։ Backup-ի ճշգրիտ ժամերը
դեռ վերջնական չեն հաստատվել։

# 15. UI / UX պահանջներ

-   Immersive workspace environment՝ հանգիստ, ստեղծագործական,
    cartoon/pixel-art-inspired։
-   Dark-first interface՝ Light և Dark mode-երով։
-   Ocean Blue, Rose և Deep Blue գունային ուղղություն։
-   Dashboard-ը զբաղեցնում է հավելվածի ամբողջ հասանելի տարածքը, ոչ թե
    փոքրիկ համակարգչի էկրանի շրջանակը։
-   Light mode՝ արևոտ ցերեկ, lamp off։ Dark mode՝ գիշեր, լուսին/աստղեր,
    warm desk lamp on։
-   Dark/Light ռեժիմների միջև typography-ն չի փոխվում՝ font family,
    size, weight, text color, line height և hierarchy։
-   Sidebar-ը collapsible է. expanded՝ icon + label, collapsed՝ icon +
    hover label, mobile՝ drawer։
-   Sidebar-ը flat է՝ առանց nested groups-ի։

## 15.1 Design Reference Library

1.  Weekly Planner
2.  Study Timer
3.  Reviews & Revision
4.  DSA Dashboard
5.  Interview Theory
6.  Interview Practice
7.  Bookshelf / Reading Tracker
8.  PDF Reader & Highlighting
9.  Courses & Certifications Reference-ները UI/UX ուղղորդում են, ոչ թե
    պարտադիր pixel-perfect կրկնօրինակ։

# 16. Activity History

  Column        Type
  ------------- ----------------
  id            UUID PK
  action_type   VARCHAR(100)
  entity_type   VARCHAR(100)
  entity_id     UUID nullable
  description   TEXT
  metadata      JSONB nullable
  created_at    TIMESTAMPTZ

Activity History table-ը տեխնիկական առաջարկ է՝ Dashboard-ի Recent
Activity-ն ապահովելու համար։ Այն պետք է լինի append-only սովորական
գործողությունների տեսանկյունից։

# 17. Ընդհանուր Database Standards & Integrity

  -----------------------------------------------------------------------
  Կանոն                               Սահմանում
  ----------------------------------- -----------------------------------
  Primary Keys                        UUID

  Timestamp                           TIMESTAMPTZ

  Naming                              snake_case; plural table names

  Foreign Keys                        Explicit FK constraints

  Junction tables                     Composite PK՝ կրկնվող կապերը
                                      կանխելու համար

  Updated timestamps                  DB trigger կամ backend-managed
                                      update

  Delete policy                       CASCADE՝ անվտանգ junction/child
                                      rows-ի համար; RESTRICT՝ պատմական
                                      տվյալների համար; SET NULL՝ միայն
                                      թույլատրելի կապերի դեպքում
  -----------------------------------------------------------------------

-   FK-ների համար անհրաժեշտ ինդեքսները պետք է ստուգվեն. PostgreSQL-ը
    referencing-side FK index ավտոմատ չի ստեղծում։
-   Topic hierarchy-ի ցիկլերը պետք է կանխվեն։
-   Session duration-ը հաշվարկվում է Pause intervals-ը հանելուց հետո։
-   Session schedule allocation-ների գումարը չի գերազանցում Session-ի
    ակտիվ տևողությունը։
-   DSA progress-ը հաշվարկվում է եզակի Problems-ով։
-   Review Logs-ը պահպանում է նախկին և հաջորդ scheduled date-երը։
-   Book current_page-ը չի գերազանցում total_pages-ը, երբ total_pages-ը
    հայտնի է։
-   Ֆայլերի DB/object storage փոփոխությունները պետք է համաձայնեցվեն
    managed workflow-ով։

# 18. Նախնական Indexing Strategy

  -----------------------------------------------------------------------
  Table                               Index candidates
  ----------------------------------- -----------------------------------
  topics                              direction_id, parent_topic_id,
                                      status; sibling-name uniqueness

  tags                                UNIQUE(lower(name))

  learning_sessions                   direction_id, topic_id, started_at

  learning_session_pauses             session_id; partial unique open
                                      pause per session

  schedule_occurrences                weekly_schedule_id, scheduled_date

  review_items                        scheduled_date, status

  review_logs                         review_item_id, reviewed_at

  dsa_problems                        status, difficulty

  dsa_problem_attempts                problem_id, attempted_at

  books                               direction_id, status

  book_highlights                     book_id, chapter_id

  activity_logs                       created_at, action_type

  backup_history                      started_at, status
  -----------------------------------------------------------------------

Սրանք նախնական index candidates են։ Վերջնական ինդեքսները պետք է հաստատել
query patterns-ի և EXPLAIN/ANALYZE-ի հիման վրա։

# 19. Non-Functional Requirements

-   Data Integrity: տվյալների կապերն ու բիզնես կանոնները պետք է
    պաշտպանված լինեն backend validation-ով և database constraints-ներով։
-   Security: գաղտնի տվյալները չպետք է հայտնվեն frontend bundle-ում կամ
    logs-ում։
-   Reliability: backup/restore-ը պետք է ներառի Database և ֆայլերը նույն
    recovery point-ից։
-   Recoverability: browser/system shutdown-ից հետո Running Timer-ը
    վերակառուցվում է timestamp-երից։
-   Maintainability: Modular Monolith և reusable Core Modules։
-   Responsive UI: desktop և mobile layout։
-   Performance: analytics queries և list endpoints-ը պետք է
    ինդեքսավորվեն ըստ իրական query patterns-ի։
-   Accessibility: controls-ի համար պետք է պահպանվեն keyboard navigation
    և readable contrast։

# 20. Բաց հարցեր և Development-ի ընթացքում ճշգրտվող որոշումներ

  -----------------------------------------------------------------------
  Հարց                                Կարգավիճակ / նշում
  ----------------------------------- -----------------------------------
  Authentication-ի հիմնական login     Բաց է՝ email/password, թե այլ
                                      եղանակ։ TOTP 2FA-ն հաստատված է։

  Միաժամանակ մեկ ակտիվ Timer          Բիզնես սահմանափակումը դեռ հաստատված
                                      չէ։

  Backup-ի ճշգրիտ ժամ                 02:00 և ամսվա առաջին օրը նախկինում
                                      առաջարկվել են, բայց հաստատված չեն։

  Telegram reminder schedule          Reminder-ների տեսակները սահմանված
                                      են, ճշգրիտ ժամերն ու
                                      հաճախականությունը բաց են։

  Activity logging coverage           Աղյուսակը առաջարկված է.
                                      գործողությունների ամբողջական ցանկը
                                      կճշգրտվի։

  File size/MIME limits               Բաց են՝ ըստ իրական ֆայլային
                                      պահանջների։

  Database migration tooling          Կընտրվի implementation-ի ընթացքում։

  Frontend state management           Կճշգրտվի module/API կառուցվածքը
                                      հստակեցնելուց հետո։

  Timer open session policy           Բաց է՝ արդյոք թույլատրվում է մի
                                      քանի Running Session։

  Open-source timer reuse             Implementation-ից առաջ
                                      ուսումնասիրել license-ը,
                                      maintenance-ը, security-ն և stack
                                      compatibility-ն։
  -----------------------------------------------------------------------

# 21. Implementation Roadmap

1.  Project foundation: repository, Vite, NestJS, PostgreSQL,
    environment configuration, migrations, linting և testing setup։
2.  Core modules: Learning Directions, Topics, Notes, Resources, Tags,
    file metadata։
3.  Authentication: հիմնական login flow, TOTP
    setup/verification/recovery։
4.  Study Tracking: weekly planner, timer, manual sessions, history։
5.  Reviews & Revision և DSA։
6.  Interview Preparation։
7.  Books & Courses, PDF reading/extraction/highlighting։
8.  Analytics և Dashboard integration։
9.  Settings, Telegram notifications, Backup & Recovery։
10. UI polish, responsive behavior, security review, integration/E2E
    tests և deployment։ Փուլերի հերթականությունը նախնական է և կարող է
    փոխվել կախված dependency-ներից և implementation-ի ռիսկից։

# 22. Acceptance Criteria --- ընդհանուր

-   Օգտատերը կարող է ստեղծել և խմբագրել Learning Directions ու nested
    Topics՝ պահպանելով hierarchy constraints-ը։
-   Notes և Resources-ը կարող են գոյություն ունենալ անկախ
    Direction/Topic-ից և կապվել մի քանի համապատասխան
    ուղղությունների/թեմաների հետ։
-   Timer-ը Start/Pause/Resume/Stop է անում, պահպանում է state-ը և
    վերականգնվում է browser/computer restart-ից հետո։
-   Study duration-ը չի ներառում Pause ժամանակը և չի կրկնակի հաշվարկվում
    Analytics-ում։
-   Weekly Planner-ը պահպանում է շաբաթների պատմությունը և չի պատճենում
    նախորդ շաբաթը ավտոմատ։
-   Review Queue-ը պահպանում է overdue item-ները և ամբողջ review
    history-ն։
-   DSA progress-ը հաշվում է եզակի խնդիրները, իսկ attempts-ը պահպանվում
    են պատմությամբ։
-   Books, Highlights և Courses/Credentials տվյալները պահպանվում են
    համապատասխան կապերով։
-   Microsoft Authenticator TOTP setup-ը QR-ով է և հաստատվում է
    6-նիշանոց կոդով։
-   Backup-ը հաջողված է համարվում միայն Database և Files backup-ների
    verification-ից հետո։
-   Dashboard-ը չի պարունակում Upcoming Tasks & Deadlines կամ Add
    Learning Task։
-   Settings-ում չկա Danger Zone կամ full data deletion գործողություն։

# Հավելված A. Հաստատված որոշումների ամփոփում

-   Personal-only Learning OS, Modular Monolith, React/TypeScript/Vite,
    NestJS/TypeScript, PostgreSQL, Cloudflare R2։
-   No general To-Do/One-time Task Management, no Portfolio Ideas, no
    Knowledge Vault։
-   Weekly Planner-ը optional է, շաբաթական առանձին, առանց auto-copy-ի։
-   Timer-ը շարունակում է հաշվարկել browser փակվելու կամ համակարգիչն
    անջատվելու դեպքում։
-   Microsoft Authenticator TOTP՝ 6-նիշանոց կոդով։
-   Reviews intervals՝ Again 1 օր, Hard 10 օր, Good 30 օր, Easy 90 օր։
-   DSA pattern-first, unique-problem progress, attempt history։
-   Interview Preparation՝ Theory և Practice, user-curated։
-   Books & Courses՝ Books և Courses & Certifications ենթաբաժիններով։
-   CS Fundamentals, Mathematics և Computational Thinking՝ նախապես
    կազմված, խմբագրելի roadmaps։
-   Analytics-ը հաշվարկվում է առկա տվյալներից, առանձին analytics tables
    չկան։
-   Backup՝ daily 30 օր, monthly 12 ամիս, Database + ֆայլեր։
-   Export/Import՝ միայն ամբողջական Backup/Restore։
-   Danger Zone չկա։
-   Dashboard-ում Upcoming Tasks & Deadlines չկա։

# Addendum --- Cyber Security Learning Direction

Status: APPROVED by the Product Owner as a separate primary learning
direction and a standalone Sidebar item. This addendum extends the
consolidated SRS draft.

## 1. Product and Navigation Update

Cyber Security is added as an independent learning direction, alongside
Software Engineering, AI Engineering, and Cloud & DevOps. It must appear
as a top-level item in the main Sidebar, not as a subsection of CS
Fundamentals or Software Engineering.

The exact placement/order of Cyber Security within the Sidebar remains
open and will be decided by the Product Owner.

## 2. Cyber Security Learning Scope

The following topic groups are the initial proposed learning scope. They
are editable learning topics, not a fixed or exhaustive curriculum:

-   Networking & Security Fundamentals
-   Linux & Operating System Security
-   Web Application Security
-   OWASP Top 10
-   Authentication & Authorization Security
-   Cryptography
-   Network Security
-   Cloud Security
-   Secure Software Development
-   Threat Modeling & Risk Assessment
-   Security Testing & Vulnerability Assessment
-   Incident Response & Digital Forensics

## 3. Data Model and Implementation

Cyber Security reuses the existing shared Learning OS data model:
learning_directions, topics, notes, resources, learning_sessions, tags,
reviews, and analytics. No Cyber-Security-specific database tables are
required for the initial scope.

Create Cyber Security as a learning_directions record. Its topic
hierarchy uses the existing topics table and follows the same progress
tracking, study-session logging, notes/resources association, review
scheduling, and analytics behavior as other learning directions.

## 4. Relationship with CS Fundamentals

CS Fundamentals retains its existing roadmap, including Computer
Security & Cryptography Fundamentals. The new Cyber Security direction
is a deeper, independent learning path. Some concepts may overlap;
shared notes and resources can be associated with multiple
directions/topics through the existing many-to-many relationships.

## 5. Acceptance Criteria

-   Cyber Security is available as a separate top-level Sidebar item.
-   Cyber Security has its own learning direction and editable topic
    hierarchy.
-   Users can create and associate notes and resources with Cyber
    Security topics.
-   Users can log study sessions and track progress for Cyber Security.
-   Cyber Security uses the existing Reviews & Revision and Analytics
    functionality.
-   The existing CS Fundamentals roadmap remains unchanged.

# Addendum --- Consolidated Technical Decisions

This addendum records the Product Owner's latest decisions and
distinguishes confirmed requirements from proposed technical defaults.

## Authentication

Email + Password + mandatory TOTP for every login. Microsoft
Authenticator is the TOTP app, not Microsoft OAuth login.

## Active Timer

Only one Active Learning Session may exist at any time. Timer duration
is reconstructed from persisted timestamps and pause intervals.

## Deployment

Must be usable from desktop and mobile. The application is hosted; see
the final addendum, Free-Tier Hosting, Storage, and Cost Policy.

## File Storage

Allowed formats: PDF, DOC, DOCX. Recommended maximum size: 25 MB per
file.

## Weekly Planner

Simple personal timetable. Weeks start Monday. Entries can be
edited/deleted during the week. No completion states, no link to
Learning Sessions, and no completion analytics.

## Notifications

One daily reminder at a user-configurable time. No Weekly Summary.
Failed notifications do not need to be queued.

## Reviews & Revision

Manual next-review date changes are allowed. Multiple independent Review
Items may refer to the same source. Deletion behavior for linked records
needs a database-level policy.

## Analytics

Keep simple and secondary; avoid complex metrics in MVP.

## Backup

Daily backup at 02:00; daily retention 30 days, monthly retention 12
months. On startup after downtime, perform one catch-up backup rather
than one backup per missed day.

## Responsive Design

Desktop and mobile phone layouts are both required.

## Security

Passwords are hashed, never plaintext. Three failed login attempts
trigger rate limiting. CSRF protection, file validation, audit logging,
and database migration management are required.

## Sidebar --- Updated Order

1.  Dashboard
2.  Software Engineering
3.  AI Engineering
4.  Cloud & DevOps
5.  System Design
6.  CS Fundamentals
7.  Data Structures & Algorithms
8.  Cyber Security
9.  Interview Preparation
10. Books & Courses
11. Planner
12. Reviews & Revision
13. Mathematics
14. Computational Thinking
15. Analytics
16. Settings

## Technical Recommendations --- Proposed Defaults

Password hashing: Argon2id with a unique salt per password, using a
maintained implementation and current secure parameters.

TOTP secret encryption: Encrypt TOTP secrets at rest using authenticated
encryption such as AES-256-GCM. Keep the encryption key outside the
database: secret/environment configuration for local self-hosting or a
managed secrets/KMS service for hosted deployment. Microsoft
Authenticator does not manage this server-side key.

Recovery codes: 10 single-use recovery codes; store only secure hashes,
show once at generation, and invalidate old codes when regenerated.

Rate limiting: Three failed login attempts followed by a recommended
15-minute cooldown. Add separate throttling for TOTP and recovery-code
attempts; use generic error messages.

CSRF: Enable CSRF protection for cookie-based authentication. Use
Secure, HttpOnly, SameSite cookies and validate request origin where
appropriate.

File validation: Allow only PDF, DOC, DOCX; maximum 25 MB. Validate
extension, MIME type, and file signature; generate server-side filenames
and store outside the public web root.

Audit retention: Recommended initial retention: 12 months. Never log
passwords, TOTP secrets, recovery codes, or private document contents.

Database migrations: Use Prisma ORM with Prisma Migrate for versioned
PostgreSQL schema migrations. Commit migration files to version control
and back up before production migrations.

Backup catch-up: On backend startup after a missed 02:00 run, perform
one catch-up backup and verify both database and file archives; do not
create a burst of backups for every missed day.

UI libraries: Choose during implementation based on maintenance,
accessibility, React/TypeScript compatibility, and license.

## Deployment Constraint

Vercel can host the frontend, but must not be treated as persistent
local file storage. If the app must remain reachable from a phone while
the user's computer is off, NestJS, PostgreSQL, and durable file storage
need always-available hosting. A local-only setup generally requires the
computer to be on and reachable for phone access.

## Remaining Open Questions

-   Confirm the proposed 25 MB per-file limit.
-   Confirm the proposed 15-minute cooldown after three failed login
    attempts.
-   Confirm 10 recovery codes and 12-month audit-log retention.
-   Set the daily reminder time and timezone behavior; 10:00 AM was only
    an example.
-   Choose database relationship behavior when linked Notes or Topics
    are deleted: restrict, cascade, or detach Review Items.

## Development & Engineering Decisions

The Product Owner approved the previously proposed engineering
direction: Redux Toolkit, RTK Query, Zod, backend DTO validation,
Vitest + React Testing Library, Playwright, Swagger/OpenAPI, structured
logging, and a Global Exception Filter. Prisma Migrate is the proposed
database migration strategy.

# Addendum --- Finalized Hosting, Storage, and Security Decisions

This addendum records the Product Owner's confirmations. Its object
storage and hosting choices were later replaced; see the final addendum,
Free-Tier Hosting, Storage, and Cost Policy.

## 1. Confirmed Decisions

Deployment model: Hosted web application. The application must remain
reachable from desktop and mobile without requiring the user's personal
computer to be powered on.

Object storage: Cloudflare R2 stores uploaded PDF, DOC, and DOCX files.
The application must not rely on the backend host's ephemeral local
filesystem for user uploads.

Maximum upload size: 25 MB per uploaded file.

Login rate limiting: After 3 failed login attempts, block further login
attempts for 3 hours. This is the Product Owner's intentional security
policy for a single-user private application.

Recovery codes: 10 single-use recovery codes; store only secure hashes.
Display codes once at generation and invalidate previous codes when
regenerated.

Audit retention: Retain audit events for 12 months. Never log passwords,
TOTP secrets, recovery codes, or private document contents.

Review deletion behavior: When a linked Note or Topic is deleted,
preserve the Review Item and detach the deleted source relationship so
review history is not lost.

Deployment access: The same account and mandatory Email + Password +
TOTP authentication are used from desktop and mobile.

## 2--4. AWS S3 Integration, Cost, and Hosting Shape (Superseded)

Replaced by the final addendum. The requirements that still apply,
including least-privilege credentials, encryption, HTTPS, and secret
handling, are restated there.

## 5. Three-Hour Login Lockout Behavior

After three consecutive failed login attempts, the account enters a
3-hour lockout. The failed-attempt counter and lockout expiry must be
stored server-side so restarting the application does not clear the
lockout. A successful fully authenticated login resets the
failed-attempt counter. Responses should not reveal whether an email
address exists. Recovery-code use must be audited and each recovery code
is single-use.

## 6. Remaining Deployment Decisions (Superseded)

See the open technical questions in the final addendum.

# Addendum --- Free-Tier Hosting, Storage, and Cost Policy

Status: Latest Product Owner decisions (December 2026). This addendum
replaces the earlier hosting stack addendum. Northflank is removed from
the planned infrastructure to avoid mandatory paid hosting. The backend
host is a preference, not a final selection, until the open questions in
section 8.3 are resolved.

## 1. Initial Hosting Direction

-   Frontend: Vercel Hobby or Cloudflare Pages (free tier). Not yet
    chosen.
-   Backend: NestJS + TypeScript, preferably on Vercel Hobby, if
    compatible with the requirements and serverless limitations.
-   Database: Neon PostgreSQL Free.
-   File and backup storage: Cloudflare R2 free allowance.
-   Source control: GitHub.
-   CI/CD: GitHub Actions free allowance.

## 2. Backend Hosting Requirements

-   Evaluate Vercel serverless deployment for NestJS before relying on
    it.
-   Account for serverless execution limits and background job
    requirements.
-   The Study Timer remains timestamp-based and must not depend on a
    continuously running process.
-   Design scheduled backups and background operations to work within
    the selected hosting architecture.
-   Keep the backend provider-independent where possible.

## 3. Database

-   Keep PostgreSQL, Prisma ORM, and Prisma Migrate.
-   Account for compute suspension, storage limits, connection
    management, and free-tier quotas.
-   Implement independent database backups; do not rely exclusively on
    Neon-managed recovery.

## 4. Object Storage Requirements

-   Use Cloudflare R2 instead of Amazon S3, through its S3-compatible
    API: the AWS SDK S3 client with the R2 endpoint.
-   Keep storage behind a backend abstraction so the provider can be
    changed with minimal application changes.
-   Keep buckets private.
-   Separate user files and backup archives using separate buckets or
    strict prefixes and permissions.
-   The NestJS backend holds all R2 credentials, which must be
    least-privilege. Never expose them in frontend code or the Git
    repository. The browser reaches R2 only through short-lived
    presigned URLs that the backend issues after authorization.
-   Use server-generated object keys and retain original filenames only
    as metadata.
-   Store object key, original filename, MIME type, size, checksum, and
    timestamps in PostgreSQL.
-   Authorize access before serving a file or issuing a short-lived link.
-   Require encryption at rest and HTTPS in transit.
-   Allow only PDF, DOC, and DOCX, up to 25 MB per file, and validate
    extension, MIME type, and file signature.
-   Do not expire user documents automatically. Apply retention rules
    only to backup archives.
-   Monitor free-tier storage and operation limits.
-   Keep all secrets (database credentials, TOTP encryption key, R2
    credentials, Telegram token) in the hosting platform's secret
    manager or equivalent, never in source control.

## 5. Cost Policy

-   Target \$0 monthly infrastructure cost for the initial MVP, where
    technically feasible.
-   Prefer free tiers. Monitor quotas and usage, and configure billing
    alerts for every provider that can charge.
-   Do not assume free tiers provide unlimited resources or
    production-grade availability, and do not promise uninterrupted 24/7
    availability.
-   No automatic paid upgrades.
-   Obtain explicit Product Owner approval before introducing any paid
    service.

## 6. Free-Tier Limits (checked 8 December 2026)

These figures can change. Verify them again before production launch.

-   Vercel Hobby functions: 4.5 MB request body and non-streamed
    response body; 300 seconds maximum duration; runtime logs kept for 1
    hour.
-   Vercel Hobby cron: each job runs at most once a day and may start at
    any point within the scheduled hour.
-   Vercel Hobby usage: 1 million function invocations, 4 CPU-hours, and
    100 GB data transfer a month. Exceeding a limit usually disables the
    feature until 30 days have passed.
-   Vercel Hobby terms: personal, non-commercial use only (reported by
    secondary sources; confirm in the Terms of Service).
-   Neon Free: 1 GB storage per project; 100 CU-hours a month; compute
    suspends after 5 minutes of inactivity; 6 hours of restore history;
    5 GB public network transfer a month.
-   Vercel Rewrites: an external destination is allowed and the browser
    address stays unchanged; proxied requests time out after 120 seconds.
-   Cloudflare R2: 10 GB-month storage, 1 million Class A and 10 million
    Class B operations a month, free egress. It requires adding an R2
    subscription through checkout, and usage above the allowance is
    billed. Presigned PUT URLs last up to 7 days, and presigned POST
    (size-limited form uploads) is not supported.
-   Cloudflare Workers Free: 5 cron triggers per account, UTC, 100,000
    requests a day, 10 ms CPU per run. cron-job.org Free: up to once a
    minute.
-   GitHub Free, private repositories: about 2,000 standard Linux
    Actions minutes a month and 500 MB artifact storage. Scheduled runs
    can be delayed or dropped.

## 7. Target Architecture

Desktop/mobile browser → Vercel or Cloudflare Pages (React + Vite) →
Vercel Functions (NestJS API, preferred) → Neon PostgreSQL and Cloudflare
R2. GitHub stores source code; GitHub Actions runs CI/CD.

## 8. Architecture Adjustments (December 2026)

The detailed design, the feasibility assessment, and the verified
provider facts are in docs/architecture/infrastructure-design.md. This
section records which parts are decided and which are only proposed.

### 8.1 Confirmed

-   Files upload directly from the browser to Cloudflare R2 through
    backend-generated presigned URLs. File contents never pass through
    Vercel Functions.
-   The 25 MB limit and the PDF, DOC, and DOCX restriction are preserved.
-   The backend verifies upload completion and metadata, and validates
    file ownership, MIME type, extension, and file signature.
-   Backup retention (30 daily, 12 monthly) is preserved and is not
    reduced without Product Owner approval.
-   The 02:00 backup, the configured daily reminder time, and catch-up
    backup after downtime are preserved. Vercel Hobby Cron is not assumed
    to provide exact-time scheduling.
-   Scheduled endpoints are protected with a secret and idempotency
    controls. Backup execution is recorded and verified.
-   Cookie-based authentication is kept where technically appropriate,
    with HttpOnly, Secure, SameSite, CSRF protection, and origin
    validation.
-   R2 storage, Class A, and Class B usage are monitored. User files and
    backup archives stay logically separate. There are no automatic
    upgrades, and paid usage needs explicit Product Owner approval.

### 8.2 Proposed, awaiting approval

-   Backups store a manifest plus one copy of each unique file, keyed by
    content checksum, in a separate bucket, instead of a full file
    archive per backup. Deleted files are kept until no retained backup
    references them.
-   Backups run in a GitHub Actions workflow.
-   A Cloudflare Worker cron trigger is the external scheduler, using a
    schedule kept in a small R2 object so the database is not polled.
-   The API is proxied under the frontend's address with Vercel
    Rewrites, which requires hosting the frontend on Vercel.
-   New uploads are refused when stored data nears the free allowance.
-   Technical tables are added for job idempotency.

### 8.3 Open technical questions

1.  NestJS compatibility. Vercel supports NestJS as a single function
    with a 250 MB bundle limit. This project's setup (NestJS 12, ESM,
    Prisma 7, Argon2) needs a trial deployment.
2.  Scheduler. Neither Cloudflare nor cron-job.org documents how closely
    a run follows its scheduled time. Measure it, together with GitHub
    workflow start latency.
3.  Time zone. The time zone for the 02:00 backup and the daily reminder
    is not specified.
4.  Backup storage. Replacing the file archive requires approval. Within
    10 GB, a full archive in every backup limits user files to about 220
    MB, while single copies allow about 4.5 GB. Measure real file and
    dump sizes before finalizing.
5.  Proxy behavior. Cookie, Origin, and Host pass-through and quota
    accounting for Vercel Rewrites are undocumented and must be tested
    in the deployed environment.
6.  R2 gaps. R2 does not verify SHA-256 at upload, and no exact-length
    enforcement is documented, so the backend checks size and checksum
    after upload. Cross-bucket copy, write-only tokens, usage alerts, and
    spending caps are not documented.
7.  Charge protection. Enabling R2 requires an R2 subscription checkout.
    Confirm whether a payment method is required and whether a hard
    spending limit exists before creating the account.
8.  Serverless state and connections. Rate limiting, lockout, audit
    events, and job results must be stored in the database, not in memory
    or short-lived logs. Proposed: Neon's pooled connection for the
    application and a direct connection for migrations.
9.  Remaining selections. Choose the frontend host and the database and
    function regions.
