/**
 * Tiny Prometheus text-format exporter. The server only needs a handful of
 * counters and gauges, so this avoids pulling in prom-client.
 */
export class Metrics {
  connectionsTotal = 0;
  connectionsRejectedTotal = 0;
  messagesReceivedTotal = 0;
  bytesReceivedTotal = 0;
  persistWritesTotal = 0;
  persistErrorsTotal = 0;
  /** Document updates sent over view-only connections and dropped. */
  readOnlyUpdatesDroppedTotal = 0;
  historyVersionsTotal = 0;
  historyErrorsTotal = 0;

  constructor(private readonly gauges: () => { rooms: number; connections: number }) {}

  render(): string {
    const { rooms, connections } = this.gauges();
    const lines: string[] = [];
    const metric = (name: string, type: 'counter' | 'gauge', help: string, value: number) => {
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, `${name} ${value}`);
    };
    metric('whiteboard_rooms_active', 'gauge', 'Rooms currently loaded in memory', rooms);
    metric('whiteboard_connections_active', 'gauge', 'Open WebSocket connections', connections);
    metric('whiteboard_connections_total', 'counter', 'WebSocket connections accepted', this.connectionsTotal);
    metric(
      'whiteboard_connections_rejected_total',
      'counter',
      'WebSocket upgrades rejected (bad room, origin or capacity)',
      this.connectionsRejectedTotal,
    );
    metric('whiteboard_messages_received_total', 'counter', 'WebSocket messages received', this.messagesReceivedTotal);
    metric('whiteboard_bytes_received_total', 'counter', 'WebSocket payload bytes received', this.bytesReceivedTotal);
    metric('whiteboard_persist_writes_total', 'counter', 'Room snapshots written', this.persistWritesTotal);
    metric('whiteboard_persist_errors_total', 'counter', 'Room snapshot writes that failed', this.persistErrorsTotal);
    metric(
      'whiteboard_readonly_updates_dropped_total',
      'counter',
      'Document updates from view-only connections that were dropped',
      this.readOnlyUpdatesDroppedTotal,
    );
    metric('whiteboard_history_versions_total', 'counter', 'Room versions saved to history', this.historyVersionsTotal);
    metric('whiteboard_history_errors_total', 'counter', 'Room versions that failed to save', this.historyErrorsTotal);
    return `${lines.join('\n')}\n`;
  }
}
