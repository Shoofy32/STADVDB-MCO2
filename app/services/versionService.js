export async function lockRecordVersion(connection, id, company) {
  await connection.execute(
    'INSERT INTO record_versions (record_id, company) VALUES (?, ?) ON DUPLICATE KEY UPDATE record_id = record_id',
    [id, company],
  );

  const [rows] = await connection.execute(
    'SELECT company, CAST(version AS CHAR) AS version, source_node, is_deleted FROM record_versions WHERE record_id = ? FOR UPDATE',
    [id],
  );

  if (rows[0].company !== company) {
    const error = new Error('This record ID belongs to a different company.');
    error.code = 'REPLICATION_CONFLICT';
    throw error;
  }
  return rows[0];
}

export async function saveRecordVersion(connection, id, version, sourceNodeId, deleted) {
  await connection.execute(
    'UPDATE record_versions SET version = ?, source_node = ?, is_deleted = ? WHERE record_id = ?',
    [version, sourceNodeId, deleted ? 1 : 0, id],
  );
}

export function isNewerVersion(version, sourceNodeId, current) {
  const incoming = BigInt(version);
  const existing = BigInt(current.version);

  return incoming > existing || (incoming === existing && sourceNodeId > current.source_node);
}

export async function applyReplica(connection, entry) {
  const { data, operation, sourceNodeId } = entry;
  const current = await lockRecordVersion(connection, data.id, data.company);

  if (!isNewerVersion(data.version, sourceNodeId, current)) return;

  // check the row too, imported records might not have version info yet
  const [rows] = await connection.execute(
    'SELECT * FROM railway WHERE `Service:RDT-ID` = ? FOR UPDATE',
    [data.id],
  );

  if (rows[0] && rows[0]['Service:Company'] !== data.company) {
    const error = new Error('The target record ID belongs to a different company.');
    error.code = 'REPLICATION_CONFLICT';
    throw error;
  }

  if (operation === 'delete') {
    await connection.execute(
      'DELETE FROM railway WHERE `Service:RDT-ID` = ? AND `Service:Company` = ?',
      [data.id, data.company],
    );
  } else {
    const { id, type, company, number, cancelledStatus } = data.record;
    await connection.execute(
      'INSERT INTO railway (`Service:RDT-ID`, `Service:Type`, `Service:Company`, `Service:Train number`, `Service:Completely cancelled`) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `Service:Type` = VALUES(`Service:Type`), `Service:Train number` = VALUES(`Service:Train number`), `Service:Completely cancelled` = VALUES(`Service:Completely cancelled`)',
      [id, type, company, number, cancelledStatus],
    );
  }

  await saveRecordVersion(connection, data.id, data.version, sourceNodeId, operation === 'delete');
}
