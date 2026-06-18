export {
  NewsDefinition,
  NewsProtocol,
  type PostKind,
  type PostData,
  type CommentData,
  type VoteData,
  type NewsSchemaMap,
} from './news';

export {
  CuratedIndexDefinition,
  CuratedIndexProtocol,
  type CuratedEntryData,
  type EntrySignals,
  type SnapshotData,
  type PeerData,
  type SubmissionData,
  type CuratedIndexSchemaMap,
} from './curated-index';

export {
  AgentStateDefinition,
  AgentStateProtocol,
  type AgentName,
  type CheckpointData,
  type TaskData,
  type TaskType,
  type NotificationData,
  type AffinityData,
  type AgentStateSchemaMap,
} from './agent-state';

/** Canonical post URI: "<authorDid>/<recordId>" — global identity of a post. */
export function postUri(authorDid: string, recordId: string): string {
  return `${authorDid}/${recordId}`;
}

export function parsePostUri(uri: string): { authorDid: string; recordId: string } {
  const i = uri.lastIndexOf('/');
  return { authorDid: uri.slice(0, i), recordId: uri.slice(i + 1) };
}
