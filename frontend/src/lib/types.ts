export type PageMeta = {
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  hasMore?: boolean;
  nextBefore?: number;
};
export type Envelope<T> = { data: T; meta?: PageMeta };
export type Category = {
  id: number;
  name: string;
  slug: string;
  description?: string;
  subcategories?: Category[];
};
export type Service = {
  id: number;
  name: string;
  description: string;
  categoryId: number | null;
  priceType: string;
  durationMinutes: number;
  modalities: string[];
  active: boolean;
  color: string;
  images: string[];
};
export type Provider = {
  id: number;
  slug: string;
  kind: "individual" | "company";
  displayName: string;
  headline: string;
  bio: string;
  city: string;
  state: string;
  category: string;
  categoryId?: number;
  specialties: string[];
  experienceYears: number;
  availability: string;
  verified: boolean;
  ratingAvg: number;
  ratingCount: number;
  completedCount: number;
  photoUrl?: string;
  coverUrl?: string;
  phone?: string;
  publicPhone?: string;
  showPhone?: boolean;
  autoApprove?: boolean;
  legalName?: string;
  memberRole?: string;
  memberPermissions?: string[];
  services?: Service[];
  areas?: { id?: number; city: string; state: string; region: string }[];
  portfolio?: { id: number; title: string; description: string; url: string }[];
};
export type User = {
  id: number;
  name: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  roles: string[];
  hasPassword: boolean;
  linkedProviders?: string[];
  providers: Pick<
    Provider,
    "id" | "slug" | "kind" | "displayName" | "memberRole"
  >[];
};
export type ServiceRequest = {
  id: number;
  title: string;
  description: string;
  categoryId: number;
  categoryName: string;
  city: string;
  state: string;
  region: string;
  modality: string;
  desiredDate?: string;
  status: string;
  budgetMinCents?: number;
  budgetMaxCents?: number;
  createdAt: string;
  proposalCount?: number;
  customerName?: string;
  customerPhotoUrl?: string | null;
  attachments?: { id: string; url: string }[];
};
export type Proposal = {
  id: number;
  requestId: number;
  providerId: number;
  priceCents: number;
  executionDays: number;
  conditions: string;
  validUntil: string;
  status: string;
  providerName?: string;
  providerSlug?: string;
  ratingAvg?: number;
  ratingCount?: number;
  requestTitle?: string;
};
export type Contract = {
  id: number;
  requestId: number;
  providerId: number;
  requestTitle: string;
  requestDescription?: string;
  providerName?: string;
  providerSlug?: string;
  conditions?: string;
  executionDays?: number;
  priceCents: number;
  status: string;
  asCustomer?: boolean;
  createdAt: string;
};
export type Appointment = {
  id: number;
  providerId: number;
  startsAt: string;
  endsAt: string;
  status: string;
  notes: string;
  services: { id: number; name: string }[];
  provider?: { id: number; name: string; slug: string };
  client: { name: string };
  side?: string;
};
export type Review = {
  id: number;
  rating: number;
  comment: string;
  customerName?: string;
  authorName?: string;
  author?: string;
  reply?: string;
  createdAt: string;
};
export type Conversation = {
  id: number;
  providerId: number;
  providerName: string;
  lastMessage: string;
  unreadCount: number;
};
export type Message = {
  id: number;
  senderUserId: number;
  body: string;
  createdAt: string;
};
export type Notification = {
  id: number;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  data: Record<string, unknown>;
};
export type ScheduleDay = {
  enabled: boolean;
  start: string;
  end: string;
  has_break: boolean;
  break_start: string;
  break_end: string;
};
export type Agenda = { id: number; name: string; schedule: ScheduleDay[] };
