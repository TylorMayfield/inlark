import type { ComponentType } from 'react'
import { HugeiconsIcon, type HugeiconsIconProps, type IconSvgElement } from '@hugeicons/react'
import {
  AiSparklesIcon as SparklesGlyph,
  AlertCircle as AlertCircleGlyph,
  AppleIcon as AppleGlyph,
  Archive as ArchiveGlyph,
  ArrowDown as ArrowDownGlyph,
  ArrowLeft as ArrowLeftGlyph,
  ArrowUp as ArrowUpGlyph,
  ArrowUpRight as ArrowUpRightGlyph,
  AtIcon as AtSignGlyph,
  BubbleChatIncomeIcon as MessageReceivedGlyph,
  Bold as BoldGlyph,
  Bookmark02Icon as BookmarkGlyph,
  Box as BoxGlyph,
  CheckmarkBadge01Icon as BadgeCheckGlyph,
  Calendar as CalendarGlyph,
  CalendarAdd02Icon as CalendarAddGlyph,
  Check as CheckGlyph,
  Coffee02Icon as CoffeeGlyph,
  ChevronDown as ChevronDownGlyph,
  ChevronLeft as ChevronLeftGlyph,
  ChevronRight as ChevronRightGlyph,
  ChevronUp as ChevronUpGlyph,
  Copy as CopyGlyph,
  CornerDownLeft as CornerDownLeftGlyph,
  Download as DownloadGlyph,
  ExternalLink as ExternalLinkGlyph,
  ViewIcon as EyeGlyph,
  File as FileGlyph,
  FileArchive as FileArchiveGlyph,
  FileImage as FileImageGlyph,
  FileImportIcon as FileImportGlyph,
  FileSpreadsheetIcon as FileSpreadsheetIconGlyph,
  FileText as FileTextGlyph,
  Folder as FolderGlyph,
  GitBranchIcon as GitBranchGlyph,
  GitMergeIcon as GitMergeGlyph,
  GitPullRequestClosedIcon as GitPullRequestClosedGlyph,
  GitPullRequestDraftIcon as GitPullRequestDraftGlyph,
  GitPullRequestIcon as GitPullRequestGlyph,
  FingerPrintIcon as FingerprintGlyph,
  FolderInputIcon as FolderInputIconGlyph,
  FolderPlus as FolderPlusGlyph,
  Forward as ForwardGlyph,
  ImageRemove01Icon as ImageRemoveGlyph,
  ImageUpload01Icon as ImageUploadGlyph,
  ImageOff as ImageOffGlyph,
  Inbox as InboxGlyph,
  Info as InfoGlyph,
  Italic as ItalicGlyph,
  Keyboard as KeyboardGlyph,
  Key01Icon as KeyGlyph,
  LabelImportantIcon as LabelImportantGlyph,
  LaptopIcon as LaptopGlyph,
  LaptopPhoneSyncIcon as DeviceSyncGlyph,
  Link2 as Link2Glyph,
  LinkForwardIcon as MailForwardGlyph,
  List as ListGlyph,
  LoaderCircle as LoaderCircleGlyph,
  LockKeyhole as LockKeyholeGlyph,
  LockKeyholeOpenIcon as LockOpenGlyph,
  LockKeyholeIcon as LockGlyph,
  KanbanIcon as KanbanGlyph,
  Layers01Icon as LayersGlyph,
  PackageIcon as PackageGlyph,
  Invoice03Icon as ReceiptGlyph,
  Mail as MailGlyph,
  MailMinus01Icon as MailMinusGlyph,
  MailOpen as MailOpenGlyph,
  Minus as MinusGlyph,
  Monitor as MonitorGlyph,
  Moon as MoonGlyph,
  MusicNote03Icon as MusicNoteGlyph,
  NextIcon as SkipForwardGlyph,
  PauseIcon as PauseGlyph,
  PreviousIcon as SkipBackGlyph,
  MoreHorizontal as MoreHorizontalGlyph,
  PanelLeftClose as PanelLeftCloseGlyph,
  PanelLeftOpen as PanelLeftOpenGlyph,
  ParagraphBulletsPoint02Icon as BulletListGlyph,
  Paperclip as PaperclipGlyph,
  PenLine as PenLineGlyph,
  PencilEdit02Icon as PencilEditGlyph,
  PinIcon as PinGlyph,
  Play as PlayGlyph,
  Plus as PlusGlyph,
  RotateCw as RotateCwGlyph,
  RefreshCw as RefreshCwGlyph,
  Reply as ReplyGlyph,
  ReplyAll as ReplyAllGlyph,
  Rows3 as Rows3Glyph,
  Search as SearchGlyph,
  Send as SendGlyph,
  Settings as SettingsGlyph,
  Share08Icon as ShareGlyph,
  SettingsIcon as SettingsIconGlyph,
  ShieldCheck as ShieldCheckGlyph,
  ShieldKeyIcon as ShieldKeyGlyph,
  ShieldX as ShieldXGlyph,
  Shuffle as ShuffleGlyph,
  SignatureIcon as SignatureGlyph,
  SlidersHorizontal as SlidersHorizontalGlyph,
  Square as SquareGlyph,
  SquarePenIcon as SquarePenGlyph,
  Star as StarGlyph,
  Sun as SunGlyph,
  TerminalIcon as TerminalGlyph,
  TestTube01Icon as TestTubeGlyph,
  Ticket01Icon as TicketGlyph,
  Trash2 as Trash2Glyph,
  Undo2 as Undo2Glyph,
  Unlink01Icon as UnlinkGlyph,
  UserCheck01Icon as UserCheckGlyph,
  UserMultiple02Icon as UsersGlyph,
  UserRound as UserRoundGlyph,
  Video01Icon as VideoGlyph,
  WifiOff as WifiOffGlyph,
  WindowsNewIcon as WindowsGlyph,
  X as XGlyph,
  LeftToRightBlockQuoteIcon as BlockQuoteGlyph,
  CheckListIcon as CheckSquareGlyph,
  CloudIcon as CloudGlyph,
  CloudFogIcon as CloudFogGlyph,
  CloudRainIcon as CloudRainGlyph,
  CloudSnowIcon as CloudSnowGlyph,
  CloudLightningIcon as CloudStormGlyph,
  SunCloud02Icon as CloudSunGlyph,
  Location01Icon as LocationGlyph,
  CloudAlertIcon as CloudAlertGlyph,
  CloudCheckIcon as CloudCheckGlyph,
  SourceCodeIcon as CodeBracketsGlyph,
  Pdf01Icon as FilePdfGlyph,
  Heading01Icon as Heading1Glyph,
  Heading02Icon as Heading2Glyph,
  Heading03Icon as Heading3Glyph,
  Image01Icon as ImageGlyph,
  Notebook01Icon as NotebookGlyph,
  LeftToRightListNumberIcon as NumberedListGlyph,
  SmileIcon as SmilePlusGlyph,
  TextStrikethroughIcon as StrikethroughGlyph,
  TextIcon as TextLinesGlyph,
  InsertColumnLeftIcon as InsertColumnLeftGlyph,
  InsertColumnRightIcon as InsertColumnRightGlyph,
  InsertRowDownIcon as InsertRowDownGlyph,
  InsertRowUpIcon as InsertRowUpGlyph,
  Table01Icon as TableGlyph,
  TextAlignCenterIcon as TextAlignCenterGlyph,
  TextAlignLeftIcon as TextAlignLeftGlyph,
  TextAlignRightIcon as TextAlignRightGlyph,
} from '@hugeicons/core-free-icons'

export type IconComponent = ComponentType<Omit<HugeiconsIconProps, 'icon'>>

const icon =
  (glyph: IconSvgElement): IconComponent =>
  (props) => <HugeiconsIcon icon={glyph} color="currentColor" {...props} />

export const AlertCircle = icon(AlertCircleGlyph)
export const Apple = icon(AppleGlyph)
export const Archive = icon(ArchiveGlyph)
export const ArrowDown = icon(ArrowDownGlyph)
export const ArrowLeft = icon(ArrowLeftGlyph)
export const ArrowUp = icon(ArrowUpGlyph)
export const ArrowUpRight = icon(ArrowUpRightGlyph)
export const AtSign = icon(AtSignGlyph)
export const MessageReceived = icon(MessageReceivedGlyph)
export const Bold = icon(BoldGlyph)
export const Bookmark = icon(BookmarkGlyph)
export const Box = icon(BoxGlyph)
export const BadgeCheck = icon(BadgeCheckGlyph)
export const Calendar = icon(CalendarGlyph)
export const CalendarAdd = icon(CalendarAddGlyph)
export const Check = icon(CheckGlyph)
export const Coffee = icon(CoffeeGlyph)
export const ChevronDown = icon(ChevronDownGlyph)
export const ChevronLeft = icon(ChevronLeftGlyph)
export const ChevronRight = icon(ChevronRightGlyph)
export const ChevronUp = icon(ChevronUpGlyph)
export const Copy = icon(CopyGlyph)
export const CornerDownLeft = icon(CornerDownLeftGlyph)
export const Download = icon(DownloadGlyph)
export const ExternalLink = icon(ExternalLinkGlyph)
export const Eye = icon(EyeGlyph)
export const File = icon(FileGlyph)
export const FileArchive = icon(FileArchiveGlyph)
export const FileImage = icon(FileImageGlyph)
export const FileImport = icon(FileImportGlyph)
export const FileSpreadsheet = icon(FileSpreadsheetIconGlyph)
export const FileText = icon(FileTextGlyph)
export const Folder = icon(FolderGlyph)
export const GitBranch = icon(GitBranchGlyph)
export const GitMerge = icon(GitMergeGlyph)
export const GitPullRequest = icon(GitPullRequestGlyph)
export const GitPullRequestClosed = icon(GitPullRequestClosedGlyph)
export const GitPullRequestDraft = icon(GitPullRequestDraftGlyph)
export const Fingerprint = icon(FingerprintGlyph)
export const FolderInput = icon(FolderInputIconGlyph)
export const FolderPlus = icon(FolderPlusGlyph)
export const Forward = icon(ForwardGlyph)
export const ImageRemove = icon(ImageRemoveGlyph)
export const ImageUpload = icon(ImageUploadGlyph)
export const ImageOff = icon(ImageOffGlyph)
export const Inbox = icon(InboxGlyph)
export const Info = icon(InfoGlyph)
export const Italic = icon(ItalicGlyph)
export const Keyboard = icon(KeyboardGlyph)
export const Key = icon(KeyGlyph)
export const LabelImportant = icon(LabelImportantGlyph)
export const Laptop = icon(LaptopGlyph)
export const DeviceSync = icon(DeviceSyncGlyph)
export const Link2 = icon(Link2Glyph)
export const List = icon(ListGlyph)
export const LoaderCircle = icon(LoaderCircleGlyph)
export const LockKeyhole = icon(LockKeyholeGlyph)
export const Lock = icon(LockGlyph)
export const LockOpen = icon(LockOpenGlyph)
export const Mail = icon(MailGlyph)
export const MailMinus = icon(MailMinusGlyph)
export const MailOpen = icon(MailOpenGlyph)
export const MailForward = icon(MailForwardGlyph)
export const Minus = icon(MinusGlyph)
export const Monitor = icon(MonitorGlyph)
export const Moon = icon(MoonGlyph)
export const MusicNote = icon(MusicNoteGlyph)
export const MoreHorizontal = icon(MoreHorizontalGlyph)
// The set draws the arrow for the panel's state; these are named for what pressing them does.
export const PanelLeftClose = icon(PanelLeftOpenGlyph)
export const PanelLeftOpen = icon(PanelLeftCloseGlyph)
export const BulletList = icon(BulletListGlyph)
export const Paperclip = icon(PaperclipGlyph)
export const PenLine = icon(PenLineGlyph)
export const PencilEdit = icon(PencilEditGlyph)
export const Pause = icon(PauseGlyph)
export const Pin = icon(PinGlyph)
export const Play = icon(PlayGlyph)
export const Plus = icon(PlusGlyph)
export const RotateCw = icon(RotateCwGlyph)
export const RefreshCw = icon(RefreshCwGlyph)
export const Reply = icon(ReplyGlyph)
export const ReplyAll = icon(ReplyAllGlyph)
export const Rows3 = icon(Rows3Glyph)
export const Search = icon(SearchGlyph)
export const Send = icon(SendGlyph)
export const Settings = icon(SettingsGlyph)
export const Share = icon(ShareGlyph)
export const SettingsIcon = icon(SettingsIconGlyph)
export const ShieldCheck = icon(ShieldCheckGlyph)
export const ShieldKey = icon(ShieldKeyGlyph)
export const ShieldX = icon(ShieldXGlyph)
export const Shuffle = icon(ShuffleGlyph)
export const Signature = icon(SignatureGlyph)
export const SkipBack = icon(SkipBackGlyph)
export const SkipForward = icon(SkipForwardGlyph)
export const SlidersHorizontal = icon(SlidersHorizontalGlyph)
export const Sparkles = icon(SparklesGlyph)
export const Square = icon(SquareGlyph)
export const SquarePen = icon(SquarePenGlyph)
export const Star = icon(StarGlyph)
export const Kanban = icon(KanbanGlyph)
export const Layers = icon(LayersGlyph)
export const Package = icon(PackageGlyph)
export const Receipt = icon(ReceiptGlyph)
export const Users = icon(UsersGlyph)
export const Sun = icon(SunGlyph)
export const Terminal = icon(TerminalGlyph)
export const TestTube = icon(TestTubeGlyph)
export const Trash2 = icon(Trash2Glyph)
export const Undo2 = icon(Undo2Glyph)
export const Ticket = icon(TicketGlyph)
export const Unlink = icon(UnlinkGlyph)
export const UserCheck = icon(UserCheckGlyph)
export const UserRound = icon(UserRoundGlyph)
export const Video = icon(VideoGlyph)
export const WifiOff = icon(WifiOffGlyph)
export const Windows = icon(WindowsGlyph)
export const X = icon(XGlyph)
export const BlockQuote = icon(BlockQuoteGlyph)
export const CheckSquare = icon(CheckSquareGlyph)
export const Cloud = icon(CloudGlyph)
export const CloudFog = icon(CloudFogGlyph)
export const CloudRain = icon(CloudRainGlyph)
export const CloudSnow = icon(CloudSnowGlyph)
export const CloudStorm = icon(CloudStormGlyph)
export const CloudSun = icon(CloudSunGlyph)
export const Location = icon(LocationGlyph)
export const CloudAlert = icon(CloudAlertGlyph)
export const CloudCheck = icon(CloudCheckGlyph)
export const CodeBrackets = icon(CodeBracketsGlyph)
export const FilePdf = icon(FilePdfGlyph)
export const Heading1 = icon(Heading1Glyph)
export const Heading2 = icon(Heading2Glyph)
export const Heading3 = icon(Heading3Glyph)
export const Image = icon(ImageGlyph)
export const Notebook = icon(NotebookGlyph)
export const NumberedList = icon(NumberedListGlyph)
export const SmilePlus = icon(SmilePlusGlyph)
export const Strikethrough = icon(StrikethroughGlyph)
export const TextLines = icon(TextLinesGlyph)
export const InsertColumnLeft = icon(InsertColumnLeftGlyph)
export const InsertColumnRight = icon(InsertColumnRightGlyph)
export const InsertRowDown = icon(InsertRowDownGlyph)
export const InsertRowUp = icon(InsertRowUpGlyph)
export const Table = icon(TableGlyph)
export const TextAlignCenter = icon(TextAlignCenterGlyph)
export const TextAlignLeft = icon(TextAlignLeftGlyph)
export const TextAlignRight = icon(TextAlignRightGlyph)
