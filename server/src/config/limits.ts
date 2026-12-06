export const limits = {
  historyDays: 30,
  historyMaxMessages: 5_000,
  crawlMaxPages: 500,
  crawlConcurrency: 4,
  retrievalTopK: 10,
  answerMaxToolSteps: 4,
  shippedReplyMaxChars: 400,
  /** A decline's reason, sent to everyone who asked. A Done line uses shippedReplyMaxChars. */
  declineReasonMaxChars: 280,
  discordMaxChars: 2_000,
  outboxMaxAttempts: 5,
  shipCheckFailuresBeforeCard: 3,
  autoPostUnlockAfter: 5,
  removedGraceDays: 7,
  /** How long after a community is connected the bot waits before reminding the team that setup isn't finished. */
  setupNudgeDelayMs: 15 * 60_000,
  teamReplyWindowHours: 24,
  memberCacheMs: 5 * 60_000,
  /**
   * Per member per hour, counted separately: escalations (cards, plus the public "flagged" reply to an @mention),
   * and acknowledgements of bug reports and requests. Past either, the bot stays silent.
   */
  escalationsPerAuthorPerHour: 5,
  /** New issues filed automatically from one member's reports per hour; past it, their reports get approval cards. */
  autoIssuesPerMemberPerHour: 3,
  /** Docs pasted or uploaded in the dashboard: per workspace, and characters per doc. */
  textDocsPerWorkspace: 200,
  textDocMaxChars: 200_000,
  /** An uploaded PDF (a handbook, course notes): its size and pages. Its text is kept up to textDocMaxChars. */
  pdfUploadMaxBytes: 15 * 1024 * 1024,
  pdfUploadMaxPages: 300,
  /** A per-server bot avatar as a base64 data URI: a 700 KB image is about 956,000 characters, inside the 1 MB JSON body limit. */
  botAvatarMaxChars: 1_000_000,
  /** Attachments read per community message, the largest file read (Claude's image limit is 5 MB), and characters kept per text file. */
  attachmentsPerMessage: 3,
  attachmentMaxBytes: 5_000_000,
  attachmentTextMaxChars: 3_000,
  /** PDFs longer than this aren't read (each page costs a few thousand tokens); they're noted by name. */
  pdfMaxPages: 20,
  /** The conversation read before a member's message: at most this many messages from the last half hour, and characters in all. */
  contextMessages: 6,
  contextWindowMinutes: 30,
  contextMaxChars: 2_000,
  /**
   * How similar two questions' embeddings must be (cosine) to count as one topic on the Overview.
   * Display only: it groups questions, and changes nothing the bot says or does. With
   * text-embedding-3-small, same-topic questions ("Is there an Android app?" / "when is the android
   * version coming out") score about 0.5 to 0.6, and neighbouring topics about 0.48 or less.
   */
  topicSimilarity: 0.5,
  /** How long a member has to answer the bot's question about a vague bug report or idea. */
  detailsReplyHours: 24,
} as const;
