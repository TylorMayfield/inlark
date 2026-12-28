import { File, FileArchive, FileImage, FileSpreadsheet, FileText } from '@inlark/ui/icons'

export const attachmentIcon = (type: string, name: string) =>
  type.startsWith('image/')
    ? FileImage
    : /zip|compressed|tar|gzip|x-7z|rar/.test(type) || /\.(zip|tar|gz|7z|rar)$/i.test(name)
      ? FileArchive
      : /spreadsheet|excel|csv/.test(type) || /\.(xlsx?|csv|ods)$/i.test(name)
        ? FileSpreadsheet
        : type === 'application/pdf' || /^text\//.test(type) || /word|document/.test(type)
          ? FileText
          : File
