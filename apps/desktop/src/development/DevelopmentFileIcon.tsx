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

export function DevelopmentFileIcon({
  name,
  kind = 'file',
}: {
  name: string;
  kind?: EntryKind;
}) {
  const icon = developmentIcon(name, kind);
  return (
    <img
      className="dev-entry-icon"
      src={`${import.meta.env.BASE_URL}development-icons/${icon}`}
      width={16}
      height={16}
      alt=""
      draggable={false}
    />
  );
}
