import associations from './file-icon-associations.json';

type EntryKind = 'file' | 'folder' | 'project';

function lookup(map: Readonly<Record<string, string>>, key: string) {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

export function developmentIcon(name: string, kind: EntryKind): string {
  const key = name.toLowerCase();
  if (kind !== 'file') {
    return (
      lookup(associations.folders, key) ??
      (kind === 'project' ? associations.rootFolder : associations.folder)
    );
  }

  const namedIcon = lookup(associations.names, key);
  if (namedIcon) return namedIcon;
  for (let dot = key.indexOf('.'); dot >= 0; dot = key.indexOf('.', dot + 1)) {
    const extensionIcon = lookup(associations.extensions, key.slice(dot + 1));
    if (extensionIcon) return extensionIcon;
  }
  return associations.file;
}

const CODE_LANGUAGE_ICON_FILES: Readonly<Record<string, string>> = {
  python: 'file.py',
  py: 'file.py',
  sql: 'file.sql',
  r: 'file.r',
  c: 'file.c',
  cpp: 'file.cpp',
  'c++': 'file.cpp',
  cc: 'file.cpp',
  cxx: 'file.cpp',
  markdown: 'note.md',
  md: 'note.md',
  note: 'note.md',
  jupyter: 'notebook.ipynb',
  ipynb: 'notebook.ipynb',
  rust: 'file.rs',
  rs: 'file.rs',
  typescript: 'file.ts',
  ts: 'file.ts',
  javascript: 'file.js',
  js: 'file.js',
  shell: 'script.sh',
  sh: 'script.sh',
  bash: 'script.sh',
  json: 'data.json',
};

export function codeLanguageIconFileName(language: string): string {
  const key = language.trim().toLowerCase();
  return lookup(CODE_LANGUAGE_ICON_FILES, key) ?? 'file.txt';
}

export function DevelopmentFileIcon({
  name,
  kind = 'file',
  size = 16,
  className,
}: {
  name: string;
  kind?: EntryKind;
  size?: number;
  className?: string;
}) {
  const icon = developmentIcon(name, kind);
  return (
    <img
      className={className ? `dev-entry-icon ${className}` : 'dev-entry-icon'}
      src={`${import.meta.env.BASE_URL}development-icons/${icon}`}
      width={size}
      height={size}
      style={
        size !== 16
          ? { width: size, height: size, flex: `0 0 ${size}px` }
          : undefined
      }
      alt=""
      draggable={false}
    />
  );
}

export function CodeLanguageIcon({
  language,
  size = 15,
  className,
}: {
  language: string;
  size?: number;
  className?: string;
}) {
  return (
    <DevelopmentFileIcon
      name={codeLanguageIconFileName(language)}
      kind="file"
      size={size}
      className={className}
    />
  );
}
