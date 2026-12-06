export type ViewType =
  | 'USER_SIGN_IN'
  | 'GAME_DASHBOARD'
  | 'USER_DRAWER'
  | 'PAYOUT_STRUCTURE'
  | 'CHANGE_GAME'
  | 'TODAYS_WINNING_NUMBERS'
  | 'TOTAL_COUNT_VIEW'
  | 'COUNT_REPORT'
  | 'TODAYS_RESULT'
  | 'PREVIOUS_WINNING_NUMBERS'
  | 'MY_PLAY_REPORT'
  | 'EDIT_DELETE_BILL'
  | 'ADMIN_SIGN_IN'
  | 'ADMIN_DRAWER'
  | 'ADMIN_USERS_LIST'
  | 'ADMIN_RESULT_MANAGEMENT'
  | 'ADMIN_REPORTS'
  | 'ADMIN_ISSUES'
  | 'ADMIN_LIMIT_BLOCK'
  | 'ADMIN_SERVER_MAINTENANCE'
  | 'ADMIN_DELETED_BILLS'
  | 'ADMIN_LOGIN_LOGS';

export interface LoginLogItem {
  id: string;
  username: string;
  role: string;
  status: 'SUCCESS' | 'FAILED' | 'DEACTIVATED' | string;
  ipAddress: string;
  deviceInfo: string;
  userAgent: string;
  createdAt: string;
}

export interface OnlineUserItem {
  id: string;
  name: string;
  username: string;
  role: string;
  deviceCount: number;
}

export interface AccountStatusItem {
  id: string;
  name: string;
  username: string;
  role: string;
  isActive: boolean;
}

export interface MasterLogsResponse {
  logs: LoginLogItem[];
  onlineUsers: OnlineUserItem[];
  accounts: AccountStatusItem[];
}

export type GameSlot = '1 PM Game' | '3 PM Game' | '6 PM Game' | '8 PM Game';

export interface AgencyNumberLimit {
  id: string;
  agencyId: string;
  agencyName: string;
  number: string;
  gameSlot: GameSlot | 'ALL';
  maxCount: number;
  createdAt: string;
}

export interface BlockedNumberRule {
  id: string;
  number: string;
  gameSlot: GameSlot | 'ALL';
  reason?: string;
  createdAt: string;
}

export interface GlobalLimitRule {
  defaultMaxCount: number;
  isEnabled: boolean;
  gameSlot: GameSlot | 'ALL';
}

export interface UserAccount {
  id: string;
  name: string;
  agencyName?: string;
  email: string;
  username: string;
  password?: string;
  role?: string;
  mode?: string;
  isActive?: boolean;
  createdAt: string;
}

export interface BetSlipItem {
  id: string;
  number: string;
  count: number;
  type: string;
  playMode?: string;
  unitPrice: number;
  totalAmount: number;
  amount?: number;
}

export interface PlacedTicket {
  id: string;
  ticketId?: string;
  userId: string;
  userName?: string;
  agencyName?: string;
  customerName?: string;
  gameSlot: GameSlot;
  items: BetSlipItem[];
  totalAmount: number;
  placedAt: string;
  createdAt?: string;
  actionType?: string;
  status?: 'PENDING' | 'WON' | 'LOST' | 'PAID';
  winAmount?: number;
}

export interface GameResult {
  id: string;
  date: string;
  gameSlot: GameSlot;
  prize1: string;
  prize2: string;
  prize3: string;
  prize4: string;
  prize5?: string;
  compliments: string[][];
  publishedAt: string;
  publishedAt1st?: string;
  publishedAtOther?: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'success' | 'error' | 'info';
}

export interface DeletedTicketItem {
  id?: string;
  number: string;
  count: number;
  type: string;
  unitPrice: number;
  totalAmount: number;
}

export interface DeletedTicket {
  id: string;
  ticketId: string;
  userId: string;
  userName?: string;
  agencyName?: string;
  customerName?: string;
  gameSlot: GameSlot | string;
  items: DeletedTicketItem[];
  totalAmount: number;
  placedAt: string;
  deletedAt: string;
  deletedBy: string;
  businessDate: string;
  status: 'DELETED';
}
