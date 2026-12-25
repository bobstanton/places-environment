import type { ProviderDefinitionBlockContext, ProviderRefreshContext, ProviderTableDefinition } from 'vaultquery/provider-types';
import { completionDetail } from "places-shared/services";
import { CodeBlockReader } from "places-shared/settings";
import { resolveNoteTextValues } from "places-shared/utils";
export { providerExpiresAt } from 'places-shared/settings';

export interface ProviderBlockKeys {
  noteText: readonly string[];
  colonText: string[];
}

export function parseProviderBlock<T>(source: string, context: ProviderDefinitionBlockContext, keys: ProviderBlockKeys, build: (block: CodeBlockReader) => T): T | Promise<T> {
  const block = new CodeBlockReader(source, { colonTextKeys: keys.colonText });
  const resolve = context.resolveNoteText;

  if (!resolve) return build(block);

  return resolveNoteTextValues(block.values, keys.noteText, text => resolve(text)).then(() => build(block));
}

export function refreshesFromSource(context: ProviderRefreshContext): boolean {
  return context.existingStatus.some(status =>
    status.definitionId === context.definitionId
    && status.lastRefreshAt !== undefined
    && (!context.requestedTables || context.requestedTables.includes(status.tableName)));
}

export function locationString(latitude: number, longitude: number): string {
  return `${latitude}, ${longitude}`;
}

export function textColumn(name: string, nullable = true): ProviderTableDefinition['columns'][number] {
  return { name, type: 'TEXT', nullable };
}

export function integerColumn(name: string, nullable = true): ProviderTableDefinition['columns'][number] {
  return { name, type: 'INTEGER', nullable };
}

export function realColumn(name: string, nullable = true): ProviderTableDefinition['columns'][number] {
  return { name, type: 'REAL', nullable };
}

export function parseRequestedTableList(value: string | undefined, aliasToTable: Record<string, string>, blockLabel: string, expectedText: string): string[] | undefined {
  const values = (value ?? '')
    .split(',')
    .map(table => table.trim().toLowerCase())
    .filter(Boolean);

  if (values.length === 0) return undefined;

  return Array.from(new Set(values.map(table => {
    const resolved = aliasToTable[table];

    if (!resolved) {
      throw new Error(`Unsupported ${blockLabel} table: ${table}. Expected ${expectedText}.`);
    }

    return resolved;
  })));
}

export function sharedValueCompletions(details: Record<string, string>, defaultValue?: string) {
  return Object.entries(details).map(([label, detail]) => ({ label, detail: completionDetail(detail, label === defaultValue) }));
}
