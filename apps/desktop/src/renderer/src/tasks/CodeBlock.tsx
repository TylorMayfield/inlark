import { Fragment } from 'react'
import './code-block.css'

const keywords = new Set(
  'const let var function return if else for while do switch case break continue class new extends import export from default async await throw try catch finally typeof instanceof in of this null undefined true false interface type public private readonly enum implements as void def lambda pass with elif except raise None True False and or not is print fn pub use impl struct trait mut self Self match mod crate move ref loop where dyn static unsafe extern select from where join left right inner outer on insert into update delete values set create table index order by group having limit distinct union all asc desc as null true false case when then end'.split(
    ' ',
  ),
)
const types = new Set(
  'string number boolean never unknown any String Number Boolean Promise Array Record Vec Option Result i32 i64 u32 u64 usize str int float bool list dict tuple set'.split(
    ' ',
  ),
)
export function codeTokens(code: string, language: string) {
  // One pass, bounded by the task note limit. React text nodes keep source inert.
  const hashComments = /^(py|python|sh|bash|shell|zsh|yml|yaml|ruby|rb)$/i.test(language)
  const sql = /^sql$/i.test(language)
  const pattern =
    /("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|#[^\n]*|--[^\n]*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g
  let last = 0
  const result: { text: string; kind: string }[] = []
  for (const match of code.matchAll(pattern)) {
    const at = match.index!
    if (at > last) result.push({ text: code.slice(last, at), kind: '' })
    const text = match[0]
    let kind = ''
    if (/^["'`]/.test(text)) kind = 'string'
    else if (
      text.startsWith('//') ||
      text.startsWith('/*') ||
      (hashComments && text.startsWith('#')) ||
      (sql && text.startsWith('--'))
    )
      kind = 'comment'
    else if (/^\d/.test(text)) kind = 'number'
    else if (keywords.has(sql ? text.toLowerCase() : text)) kind = 'keyword'
    else if (types.has(text)) kind = 'type'
    else if (/^\s*\(/.test(code.slice(at + text.length))) kind = 'function'
    result.push({ text, kind })
    last = at + text.length
  }
  if (last < code.length) result.push({ text: code.slice(last), kind: '' })
  return result
}
export function CodeBlock({ code, language }: { code: string; language: string }) {
  const lang = language.replace(/[^\w+#-]/g, '').slice(0, 24)
  return (
    <div className="task-code-block">
      <div className="task-code-language">{lang || 'Code'}</div>
      <pre tabIndex={0} aria-label={`${lang || 'Plain text'} code`}>
        <code>
          {codeTokens(code, lang).map((token, index) =>
            token.kind ? (
              <span key={index} className={`syntax-${token.kind}`}>
                {token.text}
              </span>
            ) : (
              <Fragment key={index}>{token.text}</Fragment>
            ),
          )}
        </code>
      </pre>
    </div>
  )
}
