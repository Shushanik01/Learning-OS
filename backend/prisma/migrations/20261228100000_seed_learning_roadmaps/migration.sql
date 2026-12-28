-- Phase 6.1: seeded learning roadmaps (SRS 9.3 CS Fundamentals, 9.4 Mathematics,
-- 9.5 Computational Thinking, and the Cyber Security addendum).
--
-- Each of the four fixed directions gets its topic groups (the SRS list, in SRS
-- order), each group gets four level topics (Foundation, Intermediate,
-- Advanced, Advanced / Senior), and each level gets 3-6 concrete subtopics.
-- They are ordinary topics: the user can rename, move, re-status or delete any
-- of them. Level difficulty: Foundation = BEGINNER, Intermediate =
-- INTERMEDIATE, Advanced and Advanced / Senior = ADVANCED.
--
-- Safe to run on a database that already has topics:
--   - a direction that does not exist (slug not found) is skipped;
--   - a topic with the same name under the same parent is reused, not
--     duplicated (ON CONFLICT on topics_sibling_name_key), so running this
--     twice changes nothing;
--   - new topics are appended after the existing siblings (sort_order).
-- No schema change: Prisma sees nothing here. The data lives in this file only;
-- test/db/roadmaps.db-spec.ts runs this file to check the result.
DO $seed$
DECLARE
  roadmaps jsonb := $roadmaps$
{
  "cs-fundamentals": [
    [
      "Computer Architecture & Organization",
      [
        "Binary, Hexadecimal & Data Representation",
        "Logic Gates & Boolean Circuits",
        "CPU, Memory & I/O: The Von Neumann Model",
        "Instruction Execution: Fetch–Decode–Execute"
      ],
      [
        "Instruction Set Architectures (x86-64, ARM, RISC-V)",
        "Assembly Language Basics",
        "Pipelining & Hazards",
        "Cache Hierarchy & Locality"
      ],
      [
        "Superscalar & Out-of-Order Execution",
        "Branch Prediction & Speculative Execution",
        "Multicore Processors & Cache Coherence",
        "SIMD & Vector Instructions"
      ],
      [
        "Memory Consistency Models",
        "Performance Counters & Microarchitectural Profiling",
        "GPUs & Hardware Accelerators",
        "Hardware Side-Channel Attacks (Spectre, Meltdown)"
      ]
    ],
    [
      "Operating Systems",
      [
        "What an Operating System Does",
        "Processes & Threads",
        "System Calls, User Mode & Kernel Mode",
        "File System Basics"
      ],
      [
        "CPU Scheduling Algorithms",
        "Virtual Memory & Paging",
        "Inter-Process Communication",
        "Interrupts, Signals & Context Switching"
      ],
      [
        "Kernel Architectures (Monolithic vs Microkernel)",
        "File System Internals & Journaling",
        "I/O Models (Blocking, Non-blocking, epoll, io_uring)",
        "Linux Process & Memory Management Internals"
      ],
      [
        "Containers Under the Hood (Namespaces, cgroups)",
        "Virtualization & Hypervisors",
        "OS Performance Tuning & Observability (perf, eBPF)",
        "Real-Time & Embedded OS Concepts"
      ]
    ],
    [
      "Computer Networking",
      [
        "OSI & TCP/IP Models",
        "IP Addressing & Subnetting",
        "DNS Basics",
        "HTTP Request–Response Basics"
      ],
      [
        "TCP vs UDP & Reliable Delivery",
        "TCP Flow & Congestion Control",
        "HTTP/1.1, HTTP/2 & HTTP/3",
        "TLS & the HTTPS Handshake",
        "NAT, Routing & Switching Basics"
      ],
      [
        "Load Balancing (L4 vs L7)",
        "CDNs & HTTP Caching",
        "WebSockets & Server-Sent Events",
        "Network Troubleshooting (tcpdump, Wireshark)"
      ],
      [
        "BGP & Internet Routing",
        "QUIC Internals",
        "Software-Defined Networking",
        "Designing for Latency & Network Partitions"
      ]
    ],
    [
      "Memory Management & Computer Memory",
      [
        "Memory Hierarchy (Registers, Cache, RAM, Disk)",
        "Stack vs Heap",
        "Pointers & References",
        "Memory Addresses & Alignment"
      ],
      [
        "Manual Memory Management (malloc/free)",
        "Garbage Collection Basics",
        "Memory Leaks & Dangling Pointers",
        "Virtual Address Space Layout"
      ],
      [
        "Garbage Collector Algorithms (Mark-Sweep, Generational, Concurrent)",
        "Allocator Design (Arenas, Slabs, Free Lists)",
        "Memory-Mapped Files",
        "Ownership & Borrowing (the Rust Model)"
      ],
      [
        "NUMA & Memory Locality",
        "Memory Profiling & Heap Analysis",
        "Cache-Friendly Data Layouts",
        "Memory Safety Vulnerabilities (Buffer Overflow, Use-After-Free)"
      ]
    ],
    [
      "Concurrency, Parallelism & Synchronization",
      [
        "Concurrency vs Parallelism",
        "Threads & Shared State",
        "Race Conditions",
        "Mutexes & Critical Sections"
      ],
      [
        "Deadlock, Livelock & Starvation",
        "Semaphores & Condition Variables",
        "Thread Pools & Executors",
        "Async/Await & Event Loops"
      ],
      [
        "Atomic Operations & Compare-and-Swap",
        "Lock-Free Data Structures",
        "Actor Model & Message Passing",
        "Parallel Algorithms & Amdahl's Law"
      ],
      [
        "Memory Models & Happens-Before",
        "Testing & Verifying Concurrent Code",
        "Transactional Memory",
        "Designing Highly Concurrent Systems"
      ]
    ],
    [
      "Programming Languages, Paradigms & Language Internals",
      [
        "Imperative vs Declarative Programming",
        "Types, Variables & Scope",
        "Functions, Recursion & Closures",
        "Compiled vs Interpreted Languages"
      ],
      [
        "Object-Oriented Programming Principles",
        "Functional Programming Concepts",
        "Static vs Dynamic Typing",
        "Generics & Polymorphism"
      ],
      [
        "Compilers: Lexing, Parsing & ASTs",
        "Type Systems & Type Inference",
        "Virtual Machines & Bytecode (JVM, V8)",
        "Runtime Internals: Event Loop, JIT & GC"
      ],
      [
        "Language Design Trade-offs",
        "Domain-Specific Languages",
        "Metaprogramming & Macros",
        "Formal Semantics Basics"
      ]
    ],
    [
      "Data Structures, Algorithms & Computational Complexity — Theory",
      [
        "Big-O, Big-Θ & Big-Ω Notation",
        "Arrays, Linked Lists, Stacks & Queues",
        "Searching & Sorting Basics",
        "Recursion & Recurrence Relations"
      ],
      [
        "Trees, Heaps & Hash Tables",
        "Graph Representations & Traversals",
        "Divide and Conquer & the Master Theorem",
        "Amortized Analysis"
      ],
      [
        "Dynamic Programming Theory",
        "Greedy Algorithms & Exchange Arguments",
        "Shortest Paths, Minimum Spanning Trees & Network Flow",
        "Balanced Trees (AVL, Red-Black, B-Trees)"
      ],
      [
        "P, NP & NP-Completeness",
        "Reductions & Intractability",
        "Approximation & Randomized Algorithms",
        "Lower Bounds & Advanced Complexity Classes"
      ]
    ],
    [
      "Distributed Computing Fundamentals",
      [
        "What Makes a System Distributed",
        "Client–Server & Peer-to-Peer Models",
        "Network Failures & Partial Failure",
        "Remote Procedure Calls (RPC)"
      ],
      [
        "CAP Theorem & PACELC",
        "Replication Strategies",
        "Partitioning & Sharding",
        "Consistency Models (Strong, Eventual, Causal)"
      ],
      [
        "Consensus (Paxos, Raft)",
        "Distributed Transactions (2PC, Sagas)",
        "Clocks & Ordering (Lamport, Vector Clocks)",
        "Failure Detection & Membership"
      ],
      [
        "Byzantine Fault Tolerance",
        "CRDTs & Conflict Resolution",
        "Exactly-Once Processing & Idempotency",
        "Reading Distributed Systems Papers (Dynamo, Spanner)"
      ]
    ],
    [
      "Computer Security & Cryptography Fundamentals",
      [
        "CIA Triad & Security Principles",
        "Common Threats & Attack Types",
        "Passwords, Hashing & Salting",
        "Symmetric vs Asymmetric Encryption"
      ],
      [
        "Public Key Infrastructure & Certificates",
        "Authentication vs Authorization",
        "Common Web Vulnerabilities (XSS, CSRF, SQL Injection)",
        "Secure Coding Basics"
      ],
      [
        "Cryptographic Primitives (AES, RSA, ECC)",
        "Key Exchange & Digital Signatures",
        "Access Control Models (RBAC, ABAC)",
        "Threat Modeling Basics"
      ],
      [
        "Applied Cryptography Pitfalls",
        "Zero-Knowledge Proofs & Modern Cryptography",
        "Post-Quantum Cryptography",
        "Security Architecture & Defense in Depth"
      ]
    ]
  ],
  "mathematics": [
    [
      "Arithmetic & Number Systems",
      [
        "Integers, Fractions & Decimals",
        "Order of Operations",
        "Percentages, Ratios & Proportions",
        "Exponents & Roots"
      ],
      [
        "Prime Numbers & Factorization",
        "GCD, LCM & Euclid's Algorithm",
        "Number Bases (Binary, Octal, Hexadecimal)",
        "Scientific Notation & Precision"
      ],
      [
        "Modular Arithmetic",
        "Floating-Point Representation (IEEE 754)",
        "Number Theory Basics",
        "Rounding Errors & Numerical Stability"
      ],
      [
        "Modular Inverses & the Chinese Remainder Theorem",
        "Number Theory in Cryptography",
        "Arbitrary-Precision Arithmetic",
        "Integer Overflow & Fixed-Point Arithmetic"
      ]
    ],
    [
      "Algebra",
      [
        "Variables & Expressions",
        "Linear Equations & Inequalities",
        "Polynomials & Factoring",
        "Systems of Linear Equations"
      ],
      [
        "Quadratic Equations",
        "Exponential & Logarithmic Equations",
        "Sequences & Series",
        "Absolute Value Equations & Inequalities"
      ],
      [
        "Complex Numbers",
        "The Binomial Theorem",
        "Groups & Rings Basics",
        "Recurrences & Generating Functions"
      ],
      [
        "Finite Fields",
        "Algebraic Structures in Computer Science",
        "Polynomial Algorithms (FFT Basics)",
        "Boolean Algebra & Lattices"
      ]
    ],
    [
      "Functions & Graphs",
      [
        "What a Function Is: Domain & Range",
        "Linear Functions & Slope",
        "Reading & Plotting Graphs",
        "Function Composition"
      ],
      [
        "Quadratic & Polynomial Functions",
        "Exponential & Logarithmic Functions",
        "Inverse Functions",
        "Transformations of Functions"
      ],
      [
        "Trigonometric Functions",
        "Piecewise & Step Functions",
        "Asymptotes & Growth Rates",
        "Parametric & Polar Representations"
      ],
      [
        "Comparing Growth Rates for Algorithm Analysis",
        "Multivariable Functions & Surfaces",
        "Function Approximation",
        "Visualizing Data & Functions"
      ]
    ],
    [
      "Discrete Mathematics",
      [
        "Sets & Set Operations",
        "Propositional Logic & Truth Tables",
        "Basic Counting Principles",
        "Relations & Functions"
      ],
      [
        "Proof Techniques (Direct, Contradiction, Induction)",
        "Permutations & Combinations",
        "Graph Theory Basics",
        "Predicate Logic & Quantifiers"
      ],
      [
        "Recurrence Relations",
        "Trees & Graph Algorithms",
        "Pigeonhole Principle & Inclusion–Exclusion",
        "Equivalence Relations & Partial Orders"
      ],
      [
        "Generating Functions",
        "Combinatorial Proofs",
        "Formal Languages & Automata",
        "Graph Coloring & Matching"
      ]
    ],
    [
      "Probability",
      [
        "Sample Spaces & Events",
        "Basic Probability Rules",
        "Conditional Probability",
        "Independence"
      ],
      [
        "Bayes' Theorem",
        "Random Variables",
        "Expected Value & Variance",
        "Discrete Distributions (Bernoulli, Binomial, Poisson)"
      ],
      [
        "Continuous Distributions (Uniform, Normal, Exponential)",
        "Joint & Marginal Distributions",
        "Law of Large Numbers & Central Limit Theorem",
        "Markov Chains"
      ],
      [
        "Probabilistic Analysis of Algorithms",
        "Randomized Algorithms & Hashing",
        "Information Theory & Entropy",
        "Bayesian Inference"
      ]
    ],
    [
      "Statistics & Data Analysis",
      [
        "Descriptive Statistics (Mean, Median, Mode)",
        "Spread: Range, Variance & Standard Deviation",
        "Data Visualization Basics",
        "Percentiles & Quartiles"
      ],
      [
        "Sampling & Sampling Bias",
        "Correlation vs Causation",
        "Confidence Intervals",
        "Hypothesis Testing & p-values"
      ],
      [
        "Linear Regression",
        "A/B Testing & Experiment Design",
        "Statistical Significance & Power",
        "Outliers & Robust Statistics"
      ],
      [
        "Multiple Regression",
        "Bayesian Statistics",
        "Time Series Analysis",
        "Statistics for Machine Learning"
      ]
    ],
    [
      "Linear Algebra",
      [
        "Vectors & Vector Operations",
        "Matrices & Matrix Operations",
        "Systems of Equations as Matrices",
        "The Dot Product & Its Geometric Meaning"
      ],
      [
        "Matrix Multiplication as Transformation",
        "Determinants & Inverses",
        "Vector Spaces, Span & Basis",
        "Linear Independence & Rank"
      ],
      [
        "Eigenvalues & Eigenvectors",
        "Orthogonality & Projections",
        "Matrix Decompositions (LU, QR)",
        "Singular Value Decomposition"
      ],
      [
        "Principal Component Analysis",
        "Linear Algebra in Machine Learning",
        "Numerical Linear Algebra",
        "Sparse Matrices & Graph Applications"
      ]
    ],
    [
      "Calculus",
      [
        "Limits & Continuity",
        "The Derivative as a Rate of Change",
        "Basic Differentiation Rules",
        "Introduction to Integrals"
      ],
      [
        "Chain Rule & Implicit Differentiation",
        "Applications of Derivatives (Optimization, Related Rates)",
        "Definite Integrals & Area",
        "The Fundamental Theorem of Calculus"
      ],
      [
        "Integration Techniques",
        "Sequences, Series & Taylor Expansion",
        "Partial Derivatives & Multivariable Calculus",
        "Gradients & Directional Derivatives"
      ],
      [
        "Vector Calculus",
        "Differential Equations Basics",
        "Calculus for Machine Learning (Backpropagation)",
        "Multiple Integrals"
      ]
    ],
    [
      "Optimization & Numerical Methods",
      [
        "What an Optimization Problem Is",
        "Objective Functions & Constraints",
        "Linear Programming Basics",
        "Iterative Methods: The Intuition"
      ],
      [
        "Gradient Descent",
        "Root Finding (Bisection, Newton's Method)",
        "Numerical Error & Convergence",
        "Convex vs Non-Convex Problems"
      ],
      [
        "Convex Optimization",
        "Constrained Optimization & Lagrange Multipliers",
        "Stochastic Gradient Descent & Its Variants",
        "Numerical Integration & Interpolation"
      ],
      [
        "Integer & Combinatorial Optimization",
        "Heuristics & Metaheuristics (Simulated Annealing, Genetic Algorithms)",
        "Numerical Stability & Conditioning",
        "Optimization in Machine Learning Systems"
      ]
    ]
  ],
  "computational-thinking": [
    [
      "Problem-Solving Fundamentals",
      [
        "Understanding the Problem Statement",
        "Inputs, Outputs & Constraints",
        "Working Through Examples by Hand",
        "Breaking a Problem into Steps"
      ],
      [
        "Decomposition into Subproblems",
        "Choosing a Strategy (Brute Force First)",
        "Edge Cases & Assumptions",
        "Checking & Reflecting on a Solution"
      ],
      [
        "Problem Transformation & Reduction",
        "Solving by Analogy",
        "Working Backwards",
        "Problem Solving Under Time Pressure"
      ],
      [
        "Framing Ambiguous Real-World Problems",
        "Defining Success Criteria",
        "Teaching & Explaining Solutions",
        "Building a Personal Problem-Solving Process"
      ]
    ],
    [
      "Abstraction & Modeling",
      [
        "What Abstraction Means",
        "Hiding Irrelevant Details",
        "Representing Real Things as Data",
        "Levels of Abstraction"
      ],
      [
        "Modeling Entities & Relationships",
        "Interfaces & Contracts",
        "State Machines",
        "Choosing the Right Data Model"
      ],
      [
        "Domain Modeling",
        "Leaky Abstractions",
        "Modeling with Graphs",
        "Simulation & System Models"
      ],
      [
        "Designing Abstractions That Last",
        "Abstraction Trade-offs in Architecture",
        "Formal Modeling (TLA+ Basics)",
        "Modeling Uncertainty & Change"
      ]
    ],
    [
      "Pattern Recognition",
      [
        "Spotting Repetition & Similarity",
        "Recognizing Common Problem Shapes",
        "Generalizing from Examples",
        "Classifying Problems"
      ],
      [
        "Mapping Problems to Known Algorithms",
        "Recognizing Which Data Structure Fits",
        "Design Patterns as Recognized Solutions",
        "Anti-Patterns"
      ],
      [
        "A Pattern-Based Strategy for DSA",
        "Recognizing Hidden Structure (Graphs, Intervals, Monotonicity)",
        "Patterns in System Behavior & Logs",
        "Building a Personal Pattern Library"
      ],
      [
        "Transferring Patterns Across Domains",
        "Recognizing Architectural Patterns at Scale",
        "Knowing When a Pattern Does Not Apply",
        "Mentoring Through Patterns"
      ]
    ],
    [
      "Algorithmic Thinking",
      [
        "What an Algorithm Is",
        "Sequence, Selection & Iteration",
        "Writing Pseudocode",
        "Tracing an Algorithm Step by Step"
      ],
      [
        "Recursion as a Thinking Tool",
        "Divide and Conquer Thinking",
        "Greedy Thinking",
        "Invariants & Correctness"
      ],
      [
        "Dynamic Programming Thinking",
        "Search & Backtracking Strategies",
        "Algorithm Design Trade-offs",
        "Proving Algorithms Correct"
      ],
      [
        "Designing Algorithms for Real Constraints",
        "Approximation & Heuristic Thinking",
        "Parallel & Distributed Algorithmic Thinking",
        "Evaluating Algorithms in Production"
      ]
    ],
    [
      "Data & State Reasoning",
      [
        "Variables & State",
        "Tracking State Changes",
        "Data Types & Representations",
        "Input, Processing & Output"
      ],
      [
        "Mutable vs Immutable Data",
        "State Machines & Transitions",
        "Data Flow Through a Program",
        "Invariants on Data"
      ],
      [
        "Reasoning About Shared State",
        "Consistency & Data Integrity",
        "Event Sourcing & State Reconstruction",
        "Caching & Stale State"
      ],
      [
        "Distributed State & Consistency Trade-offs",
        "Designing Data Ownership",
        "Schema Evolution & Data Migrations",
        "Reasoning About Time & Ordering"
      ]
    ],
    [
      "Logical Reasoning & Decision-Making",
      [
        "Boolean Logic",
        "Conditions & Branching",
        "Deductive vs Inductive Reasoning",
        "Truth Tables"
      ],
      [
        "Logical Fallacies",
        "Evaluating Evidence",
        "Decision Tables & Decision Trees",
        "Forming Hypotheses"
      ],
      [
        "Reasoning Under Uncertainty",
        "Structured Decision Frameworks",
        "First-Principles Thinking",
        "Cognitive Biases in Engineering"
      ],
      [
        "Architecture Decision Records (ADRs)",
        "Risk-Based Decision-Making",
        "Reversible vs Irreversible Decisions",
        "Decision-Making in Teams"
      ]
    ],
    [
      "Complexity & Trade-off Thinking",
      [
        "Time & Space Intuition",
        "Counting Operations",
        "Best, Average & Worst Case",
        "Simple vs Clever Solutions"
      ],
      [
        "Big-O Analysis in Practice",
        "Time–Space Trade-offs",
        "Readability vs Performance",
        "Precomputation & Caching Trade-offs"
      ],
      [
        "Scalability Trade-offs",
        "Consistency vs Availability Trade-offs",
        "Build vs Buy Decisions",
        "Technical Debt Trade-offs"
      ],
      [
        "Cost–Performance Trade-offs in Production",
        "Evaluating Architecture Options",
        "Communicating Trade-offs to Stakeholders",
        "Long-Term Maintainability Thinking"
      ]
    ],
    [
      "Debugging & Analytical Thinking",
      [
        "Reading Error Messages",
        "Reproducing a Bug",
        "Print & Log Debugging",
        "Using a Debugger"
      ],
      [
        "Forming & Testing Hypotheses",
        "Bisecting to Find a Bug",
        "Reading Stack Traces",
        "Writing a Failing Test First"
      ],
      [
        "Debugging Concurrency Issues",
        "Performance Debugging & Profiling",
        "Debugging in Production with Logs & Metrics",
        "Root Cause Analysis"
      ],
      [
        "Blameless Post-Mortems",
        "Debugging Distributed Systems",
        "Observability-Driven Development",
        "Building Debuggable Systems"
      ]
    ],
    [
      "Advanced Problem-Solving",
      [
        "Combining Multiple Techniques",
        "Optimizing a Working Solution",
        "Recognizing When to Simplify",
        "Practicing with Hard Problems"
      ],
      [
        "Multi-Step Problem Decomposition",
        "Constraint-Driven Solutions",
        "Mathematical Insight in Problems",
        "Solving Open-Ended Problems"
      ],
      [
        "Competitive Programming Strategies",
        "Designing Under Conflicting Constraints",
        "Probabilistic & Randomized Approaches",
        "Solving Problems with Incomplete Information"
      ],
      [
        "Tackling Novel Problems Without Known Patterns",
        "Research-Style Problem Solving",
        "Problem Solving at System Scale",
        "Guiding Others Through Hard Problems"
      ]
    ],
    [
      "Computational Thinking in Backend Engineering",
      [
        "Requests, Responses & State",
        "Modeling Data for an API",
        "Validating Input",
        "Handling Errors Predictably"
      ],
      [
        "Designing RESTful Resources",
        "Transactions & Data Consistency",
        "Idempotency & Retries",
        "Caching Strategies"
      ],
      [
        "Concurrency & Race Conditions in APIs",
        "Background Jobs & Queues",
        "Designing for Failure",
        "Observability: Logs, Metrics & Traces"
      ],
      [
        "Scalability & Capacity Planning",
        "Distributed Data Consistency",
        "Designing Resilient Systems",
        "Architecture Trade-offs in Backend Systems"
      ]
    ]
  ],
  "cyber-security": [
    [
      "Networking & Security Fundamentals",
      [
        "Security Principles: CIA, Least Privilege, Defense in Depth",
        "TCP/IP for Security",
        "Ports, Protocols & Services",
        "Common Attack Terminology"
      ],
      [
        "Packet Analysis with Wireshark",
        "Firewalls & Network Segmentation",
        "VPNs & Tunneling",
        "DNS Security Basics"
      ],
      [
        "Network Attack Techniques (Spoofing, MITM, DoS)",
        "Secure Network Architecture",
        "Zero Trust Networking",
        "Network Monitoring & Detection"
      ],
      [
        "Designing Secure Enterprise Networks",
        "Advanced Traffic Analysis",
        "Security Operations Center (SOC) Concepts",
        "Threat Intelligence"
      ]
    ],
    [
      "Linux & Operating System Security",
      [
        "Linux Command Line Basics",
        "Users, Groups & Permissions",
        "Processes & Services",
        "Logs & System Files"
      ],
      [
        "SSH Hardening",
        "sudo, setuid & Privilege Management",
        "Package Management & Patching",
        "System Hardening Basics"
      ],
      [
        "Privilege Escalation Techniques",
        "SELinux & AppArmor",
        "Auditing with auditd",
        "Windows Security Basics (Active Directory, UAC)"
      ],
      [
        "Kernel Security & Exploit Mitigations",
        "Endpoint Detection & Response",
        "Secure Baselines & CIS Benchmarks",
        "Container Host Security"
      ]
    ],
    [
      "Web Application Security",
      [
        "How the Web Works: HTTP, Cookies & Sessions",
        "The Same-Origin Policy",
        "Input Validation Basics",
        "HTTPS Everywhere"
      ],
      [
        "Cross-Site Scripting (XSS)",
        "Cross-Site Request Forgery (CSRF)",
        "SQL & NoSQL Injection",
        "CORS & Security Headers"
      ],
      [
        "Server-Side Request Forgery (SSRF)",
        "Insecure Deserialization",
        "Business Logic Vulnerabilities",
        "API Security"
      ],
      [
        "Advanced Exploitation Chains",
        "Web Application Firewalls & Bypasses",
        "Securing Microservices & GraphQL",
        "Secure Architecture Reviews"
      ]
    ],
    [
      "OWASP Top 10",
      [
        "What OWASP Is & Why the Top 10 Matters",
        "Broken Access Control",
        "Cryptographic Failures",
        "Injection"
      ],
      [
        "Insecure Design",
        "Security Misconfiguration",
        "Vulnerable & Outdated Components",
        "Identification & Authentication Failures"
      ],
      [
        "Software & Data Integrity Failures",
        "Security Logging & Monitoring Failures",
        "Server-Side Request Forgery in the Top 10",
        "OWASP ASVS & the Testing Guide"
      ],
      [
        "OWASP API Security Top 10",
        "Mapping the Top 10 to a Secure SDLC",
        "Threat-Driven Prioritization of OWASP Risks",
        "Building an AppSec Program Around OWASP"
      ]
    ],
    [
      "Authentication & Authorization Security",
      [
        "Authentication vs Authorization",
        "Password Storage (Hashing, Salting, Argon2)",
        "Sessions & Cookies",
        "Multi-Factor Authentication"
      ],
      [
        "OAuth 2.0 Flows",
        "OpenID Connect",
        "JSON Web Tokens (JWT) & Their Pitfalls",
        "Role-Based Access Control"
      ],
      [
        "Session Fixation & Hijacking",
        "Attribute- & Policy-Based Access Control",
        "Single Sign-On & SAML",
        "Passkeys & WebAuthn"
      ],
      [
        "Identity Federation Architecture",
        "Zero Trust Identity",
        "Authorization at Scale (Zanzibar-Style Models)",
        "Account Takeover Defense"
      ]
    ],
    [
      "Cryptography",
      [
        "Encryption vs Hashing vs Encoding",
        "Symmetric Encryption (AES)",
        "Asymmetric Encryption (RSA, ECC)",
        "Cryptographic Hash Functions"
      ],
      [
        "Digital Signatures",
        "Key Exchange (Diffie–Hellman)",
        "TLS in Detail",
        "Message Authentication Codes (HMAC)"
      ],
      [
        "Authenticated Encryption (AES-GCM, ChaCha20-Poly1305)",
        "Key Management & Rotation",
        "Secure Random Number Generation",
        "Common Cryptographic Mistakes"
      ],
      [
        "Cryptographic Protocol Analysis",
        "Hardware Security Modules & KMS",
        "Post-Quantum Cryptography",
        "End-to-End Encryption Design"
      ]
    ],
    [
      "Network Security",
      [
        "Firewalls & Access Control Lists",
        "Intrusion Detection vs Prevention",
        "Network Segmentation",
        "Secure Protocols (SSH, TLS, IPsec)"
      ],
      [
        "Wireless Security (WPA2, WPA3)",
        "Network Scanning with Nmap",
        "IDS Rules (Snort, Suricata)",
        "DDoS Basics & Mitigation"
      ],
      [
        "Lateral Movement & Its Detection",
        "Network Forensics",
        "Honeypots & Deception",
        "Secure Remote Access"
      ],
      [
        "Network Threat Hunting",
        "Large-Scale DDoS Defense",
        "Microsegmentation",
        "Security Architecture for Hybrid Networks"
      ]
    ],
    [
      "Cloud Security",
      [
        "The Shared Responsibility Model",
        "Cloud Identity & Access Management Basics",
        "Securing Storage Buckets",
        "Cloud Security Fundamentals (AWS, Azure, GCP)"
      ],
      [
        "Cloud Network Security (VPCs, Security Groups)",
        "Secrets Management",
        "Cloud Logging & Monitoring (CloudTrail, CloudWatch)",
        "Encryption at Rest & in Transit"
      ],
      [
        "Container & Kubernetes Security",
        "Infrastructure as Code Security",
        "Cloud Misconfiguration Attacks",
        "Serverless Security"
      ],
      [
        "Cloud Security Posture Management",
        "Multi-Account & Organization Security",
        "Cloud Incident Response",
        "Compliance in the Cloud (SOC 2, ISO 27001)"
      ]
    ],
    [
      "Secure Software Development",
      [
        "Secure Coding Principles",
        "Input Validation & Output Encoding",
        "Error Handling Without Leaking Information",
        "Dependency Hygiene"
      ],
      [
        "The Secure SDLC",
        "Code Review for Security",
        "Static Analysis (SAST)",
        "Secrets in Code & Configuration"
      ],
      [
        "Dynamic Testing (DAST) & Fuzzing",
        "Software Supply Chain Security",
        "Security in CI/CD Pipelines",
        "Security Champions & Developer Training"
      ],
      [
        "DevSecOps at Scale",
        "SBOMs & Provenance (SLSA)",
        "Secure Architecture Patterns",
        "Security Metrics for Engineering Teams"
      ]
    ],
    [
      "Threat Modeling & Risk Assessment",
      [
        "Assets, Threats & Vulnerabilities",
        "Risk = Likelihood × Impact",
        "Attack Surface",
        "Security Requirements"
      ],
      [
        "STRIDE Threat Modeling",
        "Data Flow Diagrams for Threat Modeling",
        "Attack Trees",
        "Risk Registers & Prioritization"
      ],
      [
        "PASTA & Other Methodologies",
        "Threat Modeling in Agile Teams",
        "Quantitative Risk Analysis",
        "Abuse Cases & Misuse Stories"
      ],
      [
        "Enterprise Risk Management",
        "Threat Modeling Complex Distributed Systems",
        "Security Governance & Frameworks (NIST CSF)",
        "Communicating Risk to Leadership"
      ]
    ],
    [
      "Security Testing & Vulnerability Assessment",
      [
        "Vulnerability vs Exploit vs Risk",
        "Ethics, Scope & Legal Authorization",
        "Vulnerability Scanning Basics",
        "CVEs & CVSS Scores"
      ],
      [
        "Reconnaissance & Enumeration",
        "Web Testing with Burp Suite",
        "The Vulnerability Management Lifecycle",
        "Writing Clear Security Reports"
      ],
      [
        "Penetration Testing Methodology",
        "Exploitation Basics (Metasploit)",
        "Mobile & API Security Testing",
        "Bug Bounty Practices"
      ],
      [
        "Red Team Operations",
        "Purple Teaming",
        "Advanced Exploit Development",
        "Building a Security Testing Program"
      ]
    ],
    [
      "Incident Response & Digital Forensics",
      [
        "What a Security Incident Is",
        "The Incident Response Lifecycle (NIST)",
        "Logs as Evidence",
        "Chain of Custody"
      ],
      [
        "Detection & Triage",
        "Containment, Eradication & Recovery",
        "SIEM Basics",
        "Malware Basics"
      ],
      [
        "Disk & Memory Forensics",
        "Log Analysis & Timeline Reconstruction",
        "Malware Analysis (Static & Dynamic)",
        "Incident Response Playbooks"
      ],
      [
        "Threat Hunting",
        "Incident Command & Communication",
        "Forensics in Cloud Environments",
        "Post-Incident Reviews & Lessons Learned"
      ]
    ]
  ]
}
$roadmaps$::jsonb;
  level_names text[] := ARRAY['Foundation', 'Intermediate', 'Advanced', 'Advanced / Senior'];
  level_difficulty "topic_difficulty"[] :=
    ARRAY['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'ADVANCED']::"topic_difficulty"[];
  dir_slug text;
  dir_groups jsonb;
  dir_id uuid;
  grp jsonb;
  grp_pos integer;
  grp_id uuid;
  lvl integer;
  lvl_id uuid;
  leaf text;
  leaf_pos integer;
  group_base integer;  -- sort_order of the first new group (after existing roots)
  leaf_base integer;   -- sort_order of the first new subtopic of a level
BEGIN
  FOR dir_slug, dir_groups IN SELECT key, value FROM jsonb_each(roadmaps) LOOP
    SELECT id INTO dir_id FROM learning_directions WHERE slug = dir_slug;
    CONTINUE WHEN dir_id IS NULL;

    -- Groups: root topics of the direction, appended after any existing roots.
    SELECT COALESCE(MAX(sort_order) + 1, 0) INTO group_base
      FROM topics WHERE direction_id = dir_id AND parent_topic_id IS NULL;
    FOR grp, grp_pos IN
      SELECT value, (ordinality - 1)::integer FROM jsonb_array_elements(dir_groups) WITH ORDINALITY
    LOOP
      grp_id := NULL;
      INSERT INTO topics (direction_id, parent_topic_id, name, sort_order, updated_at)
        VALUES (dir_id, NULL, grp->>0, group_base + grp_pos, CURRENT_TIMESTAMP)
        ON CONFLICT (direction_id, parent_topic_id, name) DO NOTHING
        RETURNING id INTO grp_id;
      IF grp_id IS NULL THEN
        SELECT id INTO grp_id FROM topics
          WHERE direction_id = dir_id AND parent_topic_id IS NULL AND name = grp->>0;
      END IF;

      -- Levels: elements 1..4 of the group array are the subtopics of each level.
      FOR lvl IN 1..4 LOOP
        lvl_id := NULL;
        INSERT INTO topics (direction_id, parent_topic_id, name, difficulty, sort_order, updated_at)
          VALUES (dir_id, grp_id, level_names[lvl], level_difficulty[lvl],
                  (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM topics WHERE parent_topic_id = grp_id),
                  CURRENT_TIMESTAMP)
          ON CONFLICT (direction_id, parent_topic_id, name) DO NOTHING
          RETURNING id INTO lvl_id;
        IF lvl_id IS NULL THEN
          SELECT id INTO lvl_id FROM topics WHERE parent_topic_id = grp_id AND name = level_names[lvl];
        END IF;

        SELECT COALESCE(MAX(sort_order) + 1, 0) INTO leaf_base FROM topics WHERE parent_topic_id = lvl_id;
        FOR leaf, leaf_pos IN
          SELECT value, (ordinality - 1)::integer FROM jsonb_array_elements_text(grp->lvl) WITH ORDINALITY
        LOOP
          INSERT INTO topics (direction_id, parent_topic_id, name, difficulty, sort_order, updated_at)
            VALUES (dir_id, lvl_id, leaf, level_difficulty[lvl], leaf_base + leaf_pos, CURRENT_TIMESTAMP)
            ON CONFLICT (direction_id, parent_topic_id, name) DO NOTHING;
        END LOOP;
      END LOOP;

    END LOOP;
  END LOOP;
END
$seed$;
