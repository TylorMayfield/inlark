import { readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const renderer = resolve(root, 'apps/desktop/src/renderer/src')
const native = resolve(renderer, 'native-mail')
const sources = (directory: string) =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .map((name) => resolve(directory, name))

function imports(file: string) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: { name: string; typeOnly: boolean }[] = []
  function visit(node: ts.Node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined
      const bindings = clause?.namedBindings
      const typeOnly = ts.isExportDeclaration(node)
        ? node.isTypeOnly
        : !!clause?.isTypeOnly ||
          (!clause?.name &&
            !!bindings &&
            ts.isNamedImports(bindings) &&
            bindings.elements.length > 0 &&
            bindings.elements.every((element) => element.isTypeOnly))
      found.push({ name: node.moduleSpecifier.text, typeOnly })
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push({ name: node.arguments[0].text, typeOnly: false })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const localTarget = (file: string, name: string) =>
  name.startsWith('.')
    ? resolve(dirname(file), name).replace(/\.(tsx?|js)$/, '')
    : name.startsWith('@/')
      ? resolve(renderer, name.slice(2)).replace(/\.(tsx?|js)$/, '')
      : undefined
const slash = (path: string) => path.replaceAll('\\', '/')
const inDirectory = (path: string, directory: string) => {
  const child = relative(directory, path)
  return child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child)
}

describe('architecture boundaries', () => {
  it('keeps repository UI independent of mail internals and native IPC', () => {
    const violations: string[] = []
    const repositories = resolve(renderer, 'repositories')
    for (const file of sources(repositories)) {
      for (const edge of imports(file)) {
        const target = localTarget(file, edge.name)
        if (
          /^(node:|electron$|@tauri-apps\/)/.test(edge.name) ||
          (target && inDirectory(target, native)) ||
          (target && /\/(App|JmapWorkspace|Projects|main)$/.test(slash(target))) ||
          (target === resolve(repositories, 'services') &&
            file !== resolve(repositories, 'services.ts'))
        )
          violations.push(`${relative(repositories, file)} → ${edge.name}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps the shared workspace package dependency graph acyclic', () => {
    const graph = new Map<string, string[]>()
    for (const name of readdirSync(resolve(root, 'packages'))) {
      const manifest = JSON.parse(
        readFileSync(resolve(root, 'packages', name, 'package.json'), 'utf8'),
      )
      graph.set(
        manifest.name,
        Object.keys({
          ...manifest.dependencies,
          ...manifest.devDependencies,
          ...manifest.peerDependencies,
        }).filter((dependency) => dependency.startsWith('@inlark/')),
      )
    }
    const cycles: string[] = []
    function visit(name: string, stack: string[]) {
      if (stack.includes(name)) {
        cycles.push([...stack, name].join(' → '))
        return
      }
      for (const dependency of graph.get(name) ?? []) visit(dependency, [...stack, name])
    }
    for (const name of graph.keys()) visit(name, [])
    expect(cycles).toEqual([])
  })

  it('keeps reusable packages independent of applications and mail UI', () => {
    const violations: string[] = []
    for (const name of readdirSync(resolve(root, 'packages'))) {
      const directory = resolve(root, 'packages', name)
      for (const file of sources(resolve(directory, 'src'))) {
        for (const edge of imports(file)) {
          const target = localTarget(file, edge.name)
          const crossPackageSource =
            target &&
            inDirectory(target, resolve(root, 'packages')) &&
            !inDirectory(target, directory)
          if (
            (target && inDirectory(target, resolve(root, 'apps'))) ||
            crossPackageSource ||
            ((name === 'core' || name === 'ui') && edge.name.startsWith('@inlark/')) ||
            (name !== 'ui' &&
              /^(react(?:-dom)?(?:\/|$)|@inlark\/ui(?:\/|$)|@tauri-apps\/|electron$)/.test(
                edge.name,
              ))
          )
            violations.push(`${relative(root, file)} → ${edge.name}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps native features behind contracts and below workspace composition', () => {
    const violations: string[] = []
    // Every native-mail subdirectory is a feature, including ones added after this test.
    const features = /^(?!\.\.\/)[^/]+\//
    for (const file of sources(native)) {
      const name = slash(relative(native, file))
      for (const edge of imports(file)) {
        const target = localTarget(file, edge.name)
        const nativeTarget = target && slash(relative(native, target))
        if (
          /^(node:|electron$|@tauri-apps\/)/.test(edge.name) ||
          (target && /\/(App|JmapWorkspace|main)$/.test(slash(target))) ||
          (target && /\/(main|preload|src-tauri)\//.test(slash(target))) ||
          (target === resolve(renderer, 'jmap-native') && name !== 'services.ts') ||
          (name !== 'services.ts' && target === resolve(native, 'services')) ||
          (!name.startsWith('workspace/') && nativeTarget?.startsWith('workspace/')) ||
          (!features.test(name) && nativeTarget && features.test(nativeTarget)) ||
          (['contracts.ts', 'model.ts'].includes(name) && target !== resolve(native, 'contracts'))
        )
          violations.push(`${name} → ${edge.name}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps native mail runtime dependencies acyclic', () => {
    const files = sources(native)
    const byPath = new Map(files.map((file) => [file.replace(/\.tsx?$/, ''), file]))
    const visited = new Set<string>()
    const cycles: string[] = []
    function visit(file: string, stack: string[]) {
      if (stack.includes(file)) {
        cycles.push(
          [...stack.slice(stack.indexOf(file)), file]
            .map((entry) => relative(native, entry))
            .join(' → '),
        )
        return
      }
      if (visited.has(file)) return
      visited.add(file)
      for (const edge of imports(file).filter((edge) => !edge.typeOnly)) {
        const target = localTarget(file, edge.name)
        const dependency = target && (byPath.get(target) ?? byPath.get(target + '/index'))
        if (dependency) visit(dependency, [...stack, file])
      }
    }
    for (const file of files) visit(file, [])
    expect(cycles).toEqual([])
  })

  it('keeps extracted legacy features independent of app and service composition', () => {
    const violations: string[] = []
    for (const file of sources(resolve(renderer, 'legacy-mail'))) {
      for (const edge of imports(file)) {
        const target = localTarget(file, edge.name)
        if (
          /^(node:|electron$|@tauri-apps\/)/.test(edge.name) ||
          (target && inDirectory(target, native)) ||
          (target && /\/(App|JmapWorkspace|main|api|cache)$/.test(slash(target))) ||
          (target && inDirectory(target, resolve(root, 'apps/desktop/src/main')))
        )
          violations.push(`${relative(root, file)} → ${edge.name}`)
      }
    }
    const main = resolve(root, 'apps/desktop/src/main')
    const policy = new Set([
      'auth-mail',
      'mail-mutation-service',
      'mail-submissions',
      'submission-state',
      'submission-storage',
      'submission-transport',
    ])
    for (const name of [...policy, 'mail-notifications', 'connection-records']) {
      const file = resolve(main, name + '.ts')
      for (const edge of imports(file)) {
        const target = localTarget(file, edge.name)
        if (
          target === resolve(main, 'service') ||
          (target && inDirectory(target, renderer)) ||
          (policy.has(name) && /^(electron$|@tauri-apps\/)/.test(edge.name))
        )
          violations.push(`${relative(root, file)} → ${edge.name}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps submission policy separate from storage and provider adapters', () => {
    const main = resolve(root, 'apps/desktop/src/main')
    const violations: string[] = []
    const allowedRuntime = new Map([
      ['mail-submissions', new Set(['submission-state'])],
      ['submission-state', new Set<string>()],
      ['submission-storage', new Set<string>()],
      ['submission-transport', new Set<string>()],
      ['mail-mutation-service', new Set(['mail-mutations', 'request-priority'])],
    ])
    for (const [name, allowed] of allowedRuntime) {
      const file = resolve(main, name + '.ts')
      for (const edge of imports(file).filter((edge) => !edge.typeOnly)) {
        const target = localTarget(file, edge.name)
        if (
          /^(electron$|@tauri-apps\/|@inlark\/(imap|jmap|crypto|mime)(\/|$))/.test(edge.name) ||
          (target && inDirectory(target, main) && !allowed.has(relative(main, target))) ||
          (['mail-submissions', 'submission-state', 'mail-mutation-service'].includes(name) &&
            /^node:(fs|path)(\/|$)/.test(edge.name))
        )
          violations.push(`${name} → ${edge.name}`)
      }
    }
    expect(violations).toEqual([])
  })
})
