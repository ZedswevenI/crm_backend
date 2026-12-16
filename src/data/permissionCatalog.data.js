// Source-of-truth catalog for permission keys ("<module>:<action>").
// Consumed by scripts/seed-permissions.js to populate the Permission collection.
// Edit this file to add/remove permissions, then re-run the seed script.

export const PERMISSION_MODULES = [
  {
    module: 'dashboard',
    label: 'Dashboard',
    actions: [
      'view', // legacy catch-all — still gates the original /kpis, /batch-performance, /top-performers, /summary endpoints
      'viewActiveBatches',
      'viewTotalStudents',
      'viewTotalStaff',
      'viewSystemUsers',
      'viewTodayAbsentees',
      'viewTotalQuestions',
      'viewUpcomingPtms',
      'viewUpcomingActivities',
      'viewAttendanceOverview',
      'viewStudentsByProgram',
      'viewExamPerformance',
      'viewAssignmentPerformance',
      'viewStaffByDepartment',
      'viewRecentUsers',
      'viewInactiveUsers'
    ]
  },

  { module: 'batch', label: 'Batch', actions: ['list', 'view', 'create', 'edit', 'delete', 'close', 'assignStudents', 'shuffleStudents', 'assignFaculty', 'promote', 'logLateEntry', 'addSpecialClass', 'export'] },
  { module: 'class', label: 'Class', actions: ['list', 'view'] },

  { module: 'timetable', label: 'Timetable', actions: ['list', 'create', 'view', 'edit', 'delete', 'publish', 'revertDraft', 'export'] },
  { module: 'attendance', label: 'Attendance', actions: ['list', 'mark', 'edit', 'export', 'report'] },
  { module: 'schoolAttendance', label: 'School Attendance', actions: ['list', 'mark', 'toggleStudent', 'declareHoliday', 'removeHoliday', 'finalise', 'submit', 'export', 'print'] },

  {
    module: 'exam',
    label: 'Exams',
    actions: ['list', 'create', 'view', 'edit', 'duplicate', 'delete', 'addQuestion', 'importQuestions', 'importAnswers', 'rearrangeQuestions', 'publish', 'publishResult', 'assignBatch', 'reevaluate', 'graceMarks', 'enable', 'disable', 'offlineMarksEntry', 'marksImport']
  },
  { module: 'examContent', label: 'Exam Instructions / Passage', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'examImport', label: 'Imported Exams', actions: ['list', 'view', 'delete'] },

  { module: 'test', label: 'Test (Assignments)', actions: ['list', 'create', 'view', 'edit', 'delete', 'addQuestion', 'importQuestions', 'rearrangeQuestions', 'report'] },
  { module: 'assignmentBatch', label: 'Assignment (per-batch)', actions: ['list', 'view', 'assign', 'unassign'] },
  { module: 'enableAssignment', label: 'Enable Assignment', actions: ['list', 'enableTopic', 'disableTopic', 'resetAll', 'viewTests'] },

  { module: 'student', label: 'Student', actions: ['list', 'view', 'create', 'edit', 'bulkUpload', 'imageUpload', 'rpaImport', 'boardImport', 'alumniImport', 'export'] },
  { module: 'teacher', label: 'Teachers', actions: ['list', 'view', 'edit'] },

  { module: 'reports', label: 'Reports', actions: ['view', 'export'] },
  { module: 'performance', label: 'Performance', actions: ['list', 'view', 'sync', 'override'] },

  { module: 'communication', label: 'Communication (Compose)', actions: ['create', 'previewRecipients', 'send'] },
  { module: 'communicationTemplate', label: 'Communication Templates', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'communicationEvent', label: 'Communication Event Mapping', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'communicationBulkMail', label: 'Communication Bulk Mail (Excel)', actions: ['send', 'reset'] },
  { module: 'communicationLog', label: 'Communication Sent Logs', actions: ['list', 'view', 'retry'] },

  { module: 'chat', label: 'Chat', actions: ['list', 'send', 'search'] },

  { module: 'circular', label: 'Circular', actions: ['list', 'create', 'view', 'edit', 'publish', 'delete'] },
  { module: 'feedback', label: 'Feedback', actions: ['list', 'create', 'viewResults', 'consolidatedReport', 'edit', 'changeStatus', 'delete'] },
  { module: 'feedbackTemplate', label: 'Feedback Templates', actions: ['list', 'create', 'edit', 'toggleStatus', 'delete', 'export'] },

  { module: 'activity', label: 'Activity', actions: ['list', 'create', 'view', 'edit', 'delete', 'export'] },
  { module: 'ptm', label: 'PTM', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'phase', label: 'Phase', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'knowledge', label: 'Knowledge (Library)', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'package', label: 'Package', actions: ['list', 'create', 'view', 'edit', 'enable', 'disable', 'delete'] },
  { module: 'task', label: 'Task', actions: ['list', 'create', 'view', 'edit'] },
  { module: 'invigilation', label: 'Invigilation', actions: ['list', 'create', 'view', 'edit', 'print', 'delete'] },
  { module: 'inward', label: 'Inward', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'support', label: 'Support', actions: ['list', 'view', 'assignStaff', 'updatePriority', 'updateStatus'] },

  { module: 'orgCenter', label: 'Org Masters - Center', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'orgStaff', label: 'Org Masters - Staff', actions: ['list', 'create', 'view', 'edit', 'delete'] },
  { module: 'orgUser', label: 'Org Masters - Users', actions: ['list', 'create', 'view', 'edit', 'delete', 'assignAccess'] },
  { module: 'orgProgram', label: 'Org Masters - Program', actions: ['list', 'create', 'view', 'edit', 'addSubjects', 'removeSubjects', 'examMapping', 'delete'] },
  { module: 'orgDept', label: 'Org Masters - Department', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'orgSubject', label: 'Org Masters - Subject', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'orgBankAccount', label: 'Org Masters - Bank Accounts', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'orgFeePlan', label: 'Org Masters - Fee Plan', actions: ['list', 'create', 'edit', 'delete', 'view'] },
  { module: 'orgAcademicYear', label: 'Org Masters - Academic Year', actions: ['list', 'create', 'edit', 'delete', 'view'] },
  { module: 'orgTopic', label: 'Org Masters - Topic', actions: ['list', 'create', 'edit', 'delete', 'addSubTopics'] },
  { module: 'orgSubTopic', label: 'Org Masters - Sub-topic', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'orgExamCategory', label: 'Org Masters - Exam Category', actions: ['list', 'create', 'edit', 'delete', 'addSubCategories'] },
  { module: 'orgSchoolExam', label: 'Org Masters - School Exams', actions: ['list', 'create', 'edit', 'delete'] },
  { module: 'orgHelpCenter', label: 'Org Masters - Help Center', actions: ['list', 'create', 'edit', 'delete'] },

  { module: 'notification', label: 'Notification', actions: ['list', 'markRead', 'markAllRead', 'remove'] },

  { module: 'admission', label: 'Admission', actions: ['list', 'view', 'create', 'update', 'submitForApproval', 'approve', 'reject', 'export', 'bulkUpload', 'review'] },
  { module: 'accounts', label: 'Accounts', actions: ['listPayments', 'addPayment', 'listCheques', 'reconcileCheque', 'chequeExtension', 'chequeReplacement', 'depositBatch', 'listNeft', 'updateNeftStatus'] },
  { module: 'edpQuestionPaper', label: 'EDP - Question paper', actions: ['list', 'view', 'create', 'edit', 'delete', 'export'] },
  { module: 'edpAssignment', label: 'EDP - Assignment', actions: ['list', 'view', 'create', 'edit', 'delete', 'export'] },
  { module: 'edpBooks', label: 'EDP - Books', actions: ['list', 'view', 'create', 'edit', 'delete', 'export'] },
  { module: 'edpFrontPage', label: 'EDP - Front Page', actions: ['list', 'view', 'create', 'edit', 'delete', 'export'] }
];

// Screen dependencies: granting the key on the left requires the screen to also call an endpoint
// gated by the key(s) on the right (e.g. the Admission Create screen needs a fee-plan dropdown).
// normalizePermissions() in user.controller.js auto-includes these whenever the trigger key is granted,
// so an admin never has to remember the pairing manually.
export const PERMISSION_DEPENDENCIES = {
  'admission:create': ['orgFeePlan:list', 'orgCenter:list', 'orgProgram:list', 'admission:list'],
  'edp:view': ['edp:list'],
  'edp:create': ['edp:list'],
  'edp:edit': ['edp:list', 'edp:view'],
  'edp:delete': ['edp:list'],
  'edp:export': ['edp:list', 'edp:view'],
  'edp:audit': ['edp:list', 'edp:view'],
  'edpQuestionPaper:list': ['edp:list'],
  'edpQuestionPaper:view': ['edpQuestionPaper:list', 'edp:view'],
  'edpQuestionPaper:create': ['edpQuestionPaper:list', 'edp:create'],
  'edpQuestionPaper:edit': ['edpQuestionPaper:list', 'edp:edit'],
  'edpQuestionPaper:delete': ['edpQuestionPaper:list', 'edp:delete'],
  'edpQuestionPaper:export': ['edpQuestionPaper:list', 'edp:export'],
  'edpAssignment:list': ['edp:list'],
  'edpAssignment:view': ['edpAssignment:list', 'edp:view'],
  'edpAssignment:create': ['edpAssignment:list', 'edp:create'],
  'edpAssignment:edit': ['edpAssignment:list', 'edp:edit'],
  'edpAssignment:delete': ['edpAssignment:list', 'edp:delete'],
  'edpAssignment:export': ['edpAssignment:list', 'edp:export'],
  'edpBooks:list': ['edp:list'],
  'edpBooks:view': ['edpBooks:list', 'edp:view'],
  'edpBooks:create': ['edpBooks:list', 'edp:create'],
  'edpBooks:edit': ['edpBooks:list', 'edp:edit'],
  'edpBooks:delete': ['edpBooks:list', 'edp:delete'],
  'edpBooks:export': ['edpBooks:list', 'edp:export'],
  'edpFrontPage:list': ['edp:list'],
  'edpFrontPage:view': ['edpFrontPage:list', 'edp:view'],
  'edpFrontPage:create': ['edpFrontPage:list', 'edp:create'],
  'edpFrontPage:edit': ['edpFrontPage:list', 'edp:edit'],
  'edpFrontPage:delete': ['edpFrontPage:list', 'edp:delete'],
  'edpFrontPage:export': ['edpFrontPage:list', 'edp:export']
};

// Granted to every non-admin user unconditionally (isAdmin already bypasses everything) —
// not tied to any other permission, applied on every save and backfilled once for existing users.
export const BASELINE_PERMISSIONS = ['notification:list'];
