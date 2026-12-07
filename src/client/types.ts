export type Step = { id: string; title: string; instruction: string; check: string };
export type Plan = { goal: string; prerequisites: string[]; steps: Step[]; acceptanceCriteria: string[]; pitfalls: string[] };
export type Course = { id: string; name: string; builtIn: boolean; documentCount: number };
export type CourseReference = { courseId: string; courseName: string; cardId: string; title: string; content: string; source?: string };
export type CourseImport = { course: Course; document: { id: string; name: string; chunks: number } };
export type Answer = { answer: string; courseReferences?: CourseReference[] };
export type Message = { id: string; question: string; result: Answer; createdAt: string };
export type Revision = { id: string; baseVersion: number; rationale: string; plan: Plan; createdAt: string; courseReferences?: CourseReference[] };
export type CodeFinding = {
  file: string;
  lineStart: number | null;
  lineEnd: number | null;
  severity: '高' | '中' | '低';
  category: string;
  title: string;
  detail: string;
  suggestion: string;
};
export type CodeAnalysisResult = {
  answer: string;
  summary: string;
  findings: CodeFinding[];
  planAlignment: string;
  courseReferences?: CourseReference[];
};
export type CodeFileMeta = { path: string; language: string; chars: number; truncated: boolean };
export type CodeAnalysisRecord = {
  id: string;
  workspacePath: string;
  question: string;
  files: { included: CodeFileMeta[]; omitted: { path: string; reason: string }[]; batchCount?: number; scanTruncated?: boolean };
  result: CodeAnalysisResult;
  createdAt: string;
};
export type Report = {
  completed: number;
  total: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  suggestions: string[];
  versions: { number: number; rationale: string }[];
  codeIssueCounts?: Record<string, number>;
  codeAnalyses?: { workspacePath: string; question: string; files: string[]; summary: string; findingCount: number }[];
};
export type Experiment = {
  id: string; title: string; manualId: string; manualName: string; environment: string; status: string;
  currentVersion: number; plan: Plan; progress: Record<string, { done: boolean; note: string }>;
  messages: Message[]; versions: { number: number; rationale: string; plan: Plan; createdAt: string }[];
  pending: Revision[]; report: Report | null;
  codeAnalyses: CodeAnalysisRecord[];
  courses?: Pick<Course, 'id' | 'name'>[];
};
export type Listed = { id: string; title: string; status: string; updated_at: string; manual_name: string };
export type Manual = { id: string; name: string; experimentCount: number };
export type ScanFile = { path: string; bytes: number; language: string };
export type ScanResult = { root: string; files: ScanFile[]; totalFiles: number; truncated: boolean };
export type DirectoryListing = { path: string; parent: string | null; directories: { name: string; path: string }[] };
export type CodeDraft = {
  path: string;
  scan: ScanResult | null;
  selected: string[];
  requirement: string;
  errorLog: string;
};
