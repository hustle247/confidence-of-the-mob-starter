export const DOCUMENT_TYPES = [
  { value: 'investigative_report', label: 'Investigative Report' },
  { value: 'government_record', label: 'Government Record' },
  { value: 'personal_letter', label: 'Personal Letter' },
  { value: 'newspaper_clipping', label: 'Newspaper Clipping' },
  { value: 'handwritten_note', label: 'Handwritten Note' },
  { value: 'photograph', label: 'Photograph' },
  { value: 'court_document', label: 'Court Document' },
  { value: 'book_excerpt', label: 'Book Excerpt' },
  { value: 'podcast_transcript', label: 'Podcast Transcript' },
  { value: 'external_research', label: 'External Research' },
  { value: 'other', label: 'Other' },
];

export const DOCUMENT_TYPE_VALUES = new Set(DOCUMENT_TYPES.map((t) => t.value));

export const SOURCE_CLASSIFICATIONS = [
  { value: 'original_archive_document', label: 'Original Archive Document' },
  { value: 'firsthand_account', label: 'Firsthand Account' },
  { value: 'government_record', label: 'Government Record' },
  { value: 'court_record', label: 'Court Record' },
  { value: 'contemporary_newspaper', label: 'Contemporary Newspaper' },
  { value: 'personal_correspondence', label: 'Personal Correspondence' },
  { value: 'book_narrative', label: 'Book Narrative' },
  { value: 'podcast_transcript', label: 'Podcast Transcript' },
  { value: 'interview', label: 'Interview' },
  { value: 'external_historical_research', label: 'External Historical Research' },
  { value: 'editorial_commentary', label: 'Editorial Commentary' },
];

export const SOURCE_CLASSIFICATION_VALUES = new Set(SOURCE_CLASSIFICATIONS.map((s) => s.value));

export const DATE_PRECISIONS = [
  { value: 'exact', label: 'Exact Date (YYYY-MM-DD)' },
  { value: 'month', label: 'Month & Year' },
  { value: 'year', label: 'Year Only' },
  { value: 'decade', label: 'Decade' },
  { value: 'range', label: 'Date Range' },
  { value: 'estimated', label: 'Estimated / Circa' },
  { value: 'unknown', label: 'Unknown' },
];

export const ACCESS_LEVELS = [
  { value: 'private', label: 'Private (Admin Only)' },
  { value: 'public', label: 'Public (All Visitors)' },
  { value: 'free_user', label: 'Free Registered Users' },
  { value: 'book_purchaser', label: 'Book Purchasers' },
  { value: 'premium_researcher', label: 'Premium Researchers' },
  { value: 'institutional', label: 'Journalist / Institutional' },
  { value: 'admin', label: 'Administrator Only' },
];

export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.tif',
  '.tiff',
  '.txt',
  '.docx',
  '.md',
];

export const EXTENSION_TO_MIME = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.txt': 'text/plain',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown',
};

export const NATIVE_TEXT_EXTENSIONS = new Set(['.txt', '.md', '.docx']);

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.tif', '.tiff']);

export const DISCREPANCY_CATEGORIES = [
  'name',
  'date',
  'address',
  'location',
  'dollar_amount',
  'organization',
  'case_number',
  'telephone_number',
  'illegible_passage',
];

export const READER_INTEREST_REASONS = [
  { value: 'researcher', label: 'Historical Researcher' },
  { value: 'journalist', label: 'Journalist / Writer' },
  { value: 'love_the_story', label: 'Love the Story / Book Reader' },
  { value: 'true_crime_fan', label: 'True Crime Enthusiast' },
  { value: 'knew_fred', label: 'Knew Fred or Family' },
  { value: 'for_fun', label: 'Exploring for Fun' },
  { value: 'other', label: 'Other' },
];

export const READER_INTEREST_REASON_VALUES = new Set(READER_INTEREST_REASONS.map((r) => r.value));
