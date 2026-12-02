import { XMLParser } from 'fast-xml-parser';

/**
 * SVN Status Entry
 */
export interface StatusEntry {
    path: string;
    status: SvnFileStatus;
    props: SvnPropStatus;
    changelist?: string;
    /** Added or replaced with history (svn copy/move); commits the source subtree. */
    copied?: boolean;
}

export type SvnFileStatus = 
    | 'normal'
    | 'added'
    | 'deleted'
    | 'modified'
    | 'replaced'
    | 'conflicted'
    | 'ignored'
    | 'unversioned'
    | 'missing'
    | 'obstructed'
    | 'external';

export type SvnPropStatus = 'none' | 'normal' | 'modified' | 'conflicted';

/**
 * SVN Info
 */
export interface SvnInfo {
    path: string;
    url: string;
    repositoryRoot: string;
    repositoryUuid: string;
    revision: number;
    nodeKind: 'file' | 'dir';
    lastChangedAuthor?: string;
    lastChangedRev?: number;
    lastChangedDate?: string;
}

// parseTagValue off: text such as an all-digit username ("007") or commit
// message must stay a string. htmlEntities on: decodes &#NNNN; references.
const baseOptions = {
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    htmlEntities: true,
};

const parser = new XMLParser(baseOptions);

/**
 * Property values are whitespace-significant -- svn:ignore and svn:externals
 * are newline-separated lists whose trailing newline is part of the stored
 * value -- so they must not go through the shared parser's value trimming.
 */
const rawValueParser = new XMLParser({ ...baseOptions, trimValues: false });

interface StatusXmlEntry {
    '@_path'?: string;
    'wc-status'?: { '@_item'?: SvnFileStatus; '@_props'?: SvnPropStatus; '@_copied'?: string };
}

/**
 * Parse svn status --xml output
 */
export class SvnStatusParser {
    static parse(xml: string): StatusEntry[] {
        const entries: StatusEntry[] = [];

        try {
            const result = parser.parse(xml);
            const status = result?.status;
            if (!status) {
                return entries;
            }

            // Entries in a changelist are listed under <changelist>, a sibling of
            // <target>, not inside it.
            SvnStatusParser.collect(status.target, undefined, entries);
            let changelists = status.changelist ?? [];
            if (!Array.isArray(changelists)) {
                changelists = [changelists];
            }
            for (const cl of changelists) {
                SvnStatusParser.collect(cl, cl['@_name'], entries);
            }
        } catch (error) {
            console.error('Failed to parse SVN status XML:', error);
        }

        return entries;
    }

    private static collect(container: { entry?: StatusXmlEntry | StatusXmlEntry[] } | undefined, changelist: string | undefined, entries: StatusEntry[]): void {
        let entryList = container?.entry;
        if (!entryList) {
            return;
        }
        if (!Array.isArray(entryList)) {
            entryList = [entryList];
        }
        for (const entry of entryList) {
            const path = entry['@_path'];
            const wcStatus = entry['wc-status'];
            if (path && wcStatus) {
                entries.push({
                    path,
                    status: wcStatus['@_item'] || 'normal',
                    props: wcStatus['@_props'] || 'none',
                    copied: wcStatus['@_copied'] === 'true',
                    changelist,
                });
            }
        }
    }
}

/**
 * SVN Log Entry
 */
export interface LogChangedPath {
    path: string;
    action: 'A' | 'D' | 'M' | 'R';
}

export interface LogEntry {
    revision: number;
    author: string;
    date: string;
    message: string;
    paths: LogChangedPath[];
}

/**
 * Parse svn log --xml output
 */
export class SvnLogParser {
    static parse(xml: string): LogEntry[] {
        const entries: LogEntry[] = [];

        try {
            const result = parser.parse(xml);
            let logEntries = result?.log?.logentry;
            if (!logEntries) {
                return entries;
            }

            if (!Array.isArray(logEntries)) {
                logEntries = [logEntries];
            }

            for (const entry of logEntries) {
                let pathList = entry.paths?.path;
                if (pathList && !Array.isArray(pathList)) {
                    pathList = [pathList];
                }
                const paths: LogChangedPath[] = (pathList || []).map((p: string | Record<string, string>) => ({
                    path: typeof p === 'string' ? p : p['#text'] || '',
                    action: typeof p === 'string' ? 'M' : (p['@_action'] || 'M'),
                }));

                entries.push({
                    revision: parseInt(entry['@_revision'] || '0', 10),
                    author: entry.author || '',
                    date: entry.date || '',
                    message: entry.msg || '',
                    paths,
                });
            }
        } catch (error) {
            console.error('Failed to parse SVN log XML:', error);
        }

        return entries;
    }
}

/**
 * SVN Blame Entry (per line)
 */
export interface BlameEntry {
    lineNumber: number;
    revision: number;
    author: string;
    date: string;
}

/**
 * Parse svn blame --xml output
 */
export class SvnBlameParser {
    static parse(xml: string): BlameEntry[] {
        const entries: BlameEntry[] = [];

        try {
            const result = parser.parse(xml);
            const target = result?.blame?.target;
            if (!target) {
                return entries;
            }

            let entryList = target.entry;
            if (!entryList) {
                return entries;
            }
            if (!Array.isArray(entryList)) {
                entryList = [entryList];
            }

            for (const entry of entryList) {
                entries.push({
                    lineNumber: parseInt(entry['@_line-number'] || '0', 10),
                    revision: parseInt(entry.commit?.['@_revision'] || '0', 10),
                    author: entry.commit?.author || '',
                    date: entry.commit?.date || '',
                });
            }
        } catch (error) {
            console.error('Failed to parse SVN blame XML:', error);
        }

        return entries;
    }
}

/**
 * A single versioned property.
 */
export interface SvnProperty {
    name: string;
    value: string;
}

/**
 * Parse svn proplist --xml -v output
 */
export class SvnPropListParser {
    static parse(xml: string): SvnProperty[] {
        const properties: SvnProperty[] = [];

        try {
            const result = rawValueParser.parse(xml);
            const target = result?.properties?.target;
            if (!target) {
                return properties;
            }

            let propList = target.property;
            if (!propList) {
                return properties;
            }
            if (!Array.isArray(propList)) {
                propList = [propList];
            }

            for (const prop of propList) {
                // A property with an empty value parses to '', and svn:executable
                // to the bare string '*', so the element is not always an object.
                const value =
                    typeof prop === 'string' || typeof prop === 'number'
                        ? String(prop)
                        : String(prop?.['#text'] ?? '');
                properties.push({
                    name: typeof prop === 'object' ? prop['@_name'] || '' : '',
                    value,
                });
            }
        } catch (error) {
            console.error('Failed to parse SVN proplist XML:', error);
        }

        return properties;
    }
}

export class SvnInfoParser {
    static parse(xml: string): SvnInfo | undefined {
        try {
            const result = parser.parse(xml);
            const entry = result?.info?.entry;
            
            if (!entry) {
                return undefined;
            }

            return {
                path: entry['@_path'] || '',
                url: entry.url || '',
                repositoryRoot: entry.repository?.root || '',
                repositoryUuid: entry.repository?.uuid || '',
                revision: parseInt(entry['@_revision'] || '0', 10),
                nodeKind: entry['@_kind'] || 'dir',
                lastChangedAuthor: entry.commit?.author,
                lastChangedRev: entry.commit?.['@_revision'] 
                    ? parseInt(entry.commit['@_revision'], 10) 
                    : undefined,
                lastChangedDate: entry.commit?.date,
            };
        } catch (error) {
            console.error('Failed to parse SVN info XML:', error);
            return undefined;
        }
    }
}
