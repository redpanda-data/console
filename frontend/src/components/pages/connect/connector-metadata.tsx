import { RedpandaLogo } from 'components/redpanda-ui/components/redpanda-logo';
import type { JSX } from 'react';
import { docsLinks } from 'utils/docs-links';

import AmazonS3 from '../../../assets/connectors/amazon-s3.png';
import ApacheLogo from '../../../assets/connectors/apache.svg';
import CassandraLogo from '../../../assets/connectors/cassandra.png';
import ConfluentLogo from '../../../assets/connectors/confluent.png';
import DB2Logo from '../../../assets/connectors/db2.png';
import DebeziumLogo from '../../../assets/connectors/debezium.png';
import ElasticLogo from '../../../assets/connectors/elastic.svg';
import BigQueryLogo from '../../../assets/connectors/google-bigquery.svg';
import GoogleCloudStorageLogo from '../../../assets/connectors/google-cloud-storage.png';
import PubSubLogo from '../../../assets/connectors/google-pub-sub.svg';
import HdfsLogo from '../../../assets/connectors/hdfs.png';
import IbmMqLogo from '../../../assets/connectors/ibm-mq.svg';
import IcebergLogo from '../../../assets/connectors/iceberg.png';
import JdbcLogo from '../../../assets/connectors/jdbc.png';
import MongoDBLogo from '../../../assets/connectors/mongodb.png';
import MsSqlLogo from '../../../assets/connectors/mssql.png';
import MySqlLogo from '../../../assets/connectors/mysql.svg';
import Neo4jLogo from '../../../assets/connectors/neo4j.svg';
import PostgresqlLogo from '../../../assets/connectors/postgres.png';
import SalesforceLogo from '../../../assets/connectors/salesforce.png';
import ServicenowLogo from '../../../assets/connectors/servicenow.png';
import SnowflakeLogo from '../../../assets/connectors/snowflake.png';
import TwitterLogo from '../../../assets/connectors/twitter.svg';

export type ConnectorMetadata = {
  readonly className?: string; // match by exact match
  readonly classNamePrefix?: string; // match by prefix

  readonly logo?: JSX.Element;
  readonly friendlyName?: string; // override display name (instead of just 'className without namespace')
  readonly description?: string;
  readonly learnMoreLink?: string;
  readonly author?: string;
};

const fallbackConnector: ConnectorMetadata = {
  logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
};

// Order of entries matters:
// - first step is checking if there is any exact match for 'className'
// - second step is going through the list and taking the first entry where 'classNamePrefix' matches
const connectorMetadata: ConnectorMetadata[] = [
  // Apache Connectors
  {
    classNamePrefix: 'org.apache.kafka.connect.mirror.MirrorSourceConnector',
    logo: <img alt="Apache Software Foundation logo" className="connectorLogo" src={ApacheLogo} />,
    author: 'Apache Software Foundation',
    friendlyName: 'Kafka cluster topics',
    description: 'Imports messages from another Kafka cluster, using MirrorSourceConnector',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mmaker-source-connector'),
  } as const,
  {
    classNamePrefix: 'org.apache.kafka.connect.mirror.MirrorCheckpointConnector',
    logo: <img alt="Apache Software Foundation logo" className="connectorLogo" src={ApacheLogo} />,
    author: 'Apache Software Foundation',
    friendlyName: 'Kafka cluster offsets',
    description: 'Imports consumer group offsets from another Kafka cluster, using MirrorCheckpointConnector',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mmaker-checkpoint-connector'),
  } as const,
  {
    classNamePrefix: 'org.apache.kafka.connect.mirror.MirrorHeartbeatConnector',
    logo: <img alt="Apache Software Foundation logo" className="connectorLogo" src={ApacheLogo} />,
    author: 'Apache Software Foundation',
    friendlyName: 'Heartbeat',
    description: 'Generates heartbeat messages to local heartbeat topic',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mmaker-heartbeat-connector'),
  } as const,
  // Confluent Connectors
  {
    classNamePrefix: 'io.confluent.connect.hdfs.',
    logo: <img alt="HDFS logo" className="connectorLogo" src={HdfsLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.s3.',
    logo: <img alt="Amazon S3 logo" className="connectorLogo" src={AmazonS3} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.jms.',
    logo: <img alt="JMS logo" className="connectorLogo" src={JdbcLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.jdbc.',
    logo: <img alt="JDBC logo" className="connectorLogo" src={JdbcLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.salesforce.',
    logo: <img alt="Salesforce logo" className="connectorLogo" src={SalesforceLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.servicenow.',
    logo: <img alt="Servicenow logo" className="connectorLogo" src={ServicenowLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.elasticsearch.',
    logo: <img alt="Elastic logo" className="connectorLogo" src={ElasticLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.gcp.pubsub.',
    logo: <img alt="Google PubSub logo" className="connectorLogo" src={PubSubLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'io.confluent.connect.cassandra.',
    logo: <img alt="Cassandra logo" className="connectorLogo" src={CassandraLogo} />,
    author: 'Confluent',
  } as const,

  // Debezium Connectors
  {
    classNamePrefix: 'io.debezium.connector.mysql.',
    logo: <img alt="MySQL logo" className="connectorLogo" src={MySqlLogo} />,
    author: 'Debezium',
    friendlyName: 'MySQL (Debezium)',
    description: 'Imports a stream of changes from MySQL, Amazon RDS and Amazon Aurora',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mysql-source-connector'),
  } as const,
  {
    classNamePrefix: 'io.debezium.connector.mongodb.',
    logo: <img alt="MongoDB logo" className="connectorLogo" src={MongoDBLogo} />,
    author: 'Debezium',
  } as const,
  {
    classNamePrefix: 'io.debezium.connector.postgresql.',
    logo: <img alt="PostgreSQL logo" className="connectorLogo" src={PostgresqlLogo} />,
    author: 'Debezium',
    friendlyName: 'PostgreSQL (Debezium)',
    description: 'Imports a stream of changes from PostgreSQL',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-postgresql-connector'),
  } as const,
  {
    classNamePrefix: 'io.debezium.connector.sqlserver.',
    logo: <img alt="Microsoft SQL Server logo" className="connectorLogo" src={MsSqlLogo} />,
    author: 'Debezium',
    friendlyName: 'SQL Server (Debezium)',
    description: 'Imports a stream of changes from Microsoft SQL Server',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-sqlserver-connector'),
  } as const,
  {
    classNamePrefix: 'io.debezium.connector.cassandra.',
    logo: <img alt="Cassandra logo" className="connectorLogo" src={CassandraLogo} />,
    author: 'Debezium',
  } as const,
  {
    classNamePrefix: 'io.debezium.connector.db2.',
    logo: <img alt="IBM DB2 logo" className="connectorLogo" src={DB2Logo} />,
    author: 'Debezium',
  } as const,

  // Redpanda Connectors
  {
    classNamePrefix: 'com.redpanda.kafka.connect.s3.',
    logo: <img alt="Amazon S3 logo" className="connectorLogo" src={AmazonS3} />,
    author: 'Redpanda',
    friendlyName: 'S3',
    description: 'Exports messages to files in S3 buckets',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-s3-sink-connector'),
  } as const,
  {
    classNamePrefix: 'com.redpanda.kafka.connect.gcs.',
    logo: <img alt="Google Cloud Storage logo" className="connectorLogo" src={GoogleCloudStorageLogo} />,
    author: 'Redpanda',
    friendlyName: 'Google Cloud Storage',
    description: 'Exports messages to files in Google Cloud Storage',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-gcs-connector'),
  } as const,
  {
    classNamePrefix: 'com.redpanda.kafka.connect.jdbc.JdbcSourceConnector',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'Redpanda',
    friendlyName: 'JDBC',
    description: 'Imports batches of rows from MySQL, PostgreSQL, SQLite and SQL Server',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-jdbc-source-connector'),
  } as const,
  {
    classNamePrefix: 'com.redpanda.kafka.connect.jdbc.JdbcSinkConnector',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'Redpanda',
    friendlyName: 'JDBC',
    description: 'Exports messages to tables in MySQL, PostgreSQL, SQLite and SQL Server',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-jdbc-sink-connector'),
  } as const,

  // Stream Reactor / Lenses
  {
    classNamePrefix: 'com.datamountaineer.streamreactor.connect.cassandra.',
    logo: <img alt="Cassandra logo" className="connectorLogo" src={CassandraLogo} />,
    author: 'Lenses',
  } as const,

  // WePay Connectors
  {
    classNamePrefix: 'com.wepay.kafka.connect.bigquery.',
    logo: <img alt="Google BigQuery logo" className="connectorLogo" src={BigQueryLogo} />,
    author: 'WePay',
    friendlyName: 'Google BigQuery',
    description: 'Exports messages to Google BigQuery tables',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-gcp-bigquery-connector'),
  } as const,

  // Snowflake Connectors
  {
    classNamePrefix: 'com.snowflake.kafka.connector',
    logo: <img alt="Snowflake logo" className="connectorLogo" src={SnowflakeLogo} />,
    author: 'Snowflake',
    friendlyName: 'Snowflake',
    description: 'Exports messages to Snowflake tables',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-snowflake-connector'),
  } as const,

  // MongoDB Connectors
  {
    classNamePrefix: 'com.mongodb.kafka.connect.MongoSourceConnector',
    logo: <img alt="MongoDB logo" className="connectorLogo" src={MongoDBLogo} />,
    author: 'MongoDB',
    friendlyName: 'MongoDB',
    description: 'Imports collections from MongoDB',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mongodb-source-connector'),
  } as const,
  {
    classNamePrefix: 'com.mongodb.kafka.connect.MongoSinkConnector',
    logo: <img alt="MongoDB logo" className="connectorLogo" src={MongoDBLogo} />,
    author: 'MongoDB',
    friendlyName: 'MongoDB',
    description: 'Exports messages to MongoDB collections',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-mongodb-sink-connector'),
  } as const,

  // Iceberg Connectors
  {
    classNamePrefix: 'org.apache.iceberg.connect.IcebergSinkConnector',
    logo: <img alt="Iceberg logo" className="connectorLogo" src={IcebergLogo} />,
    author: 'Tabular',
    friendlyName: 'Iceberg',
    description: 'Exports messages to Iceberg tables',
    learnMoreLink: docsLinks.cloud.managedConnectorGuide('create-iceberg-sink-connector'),
  } as const,

  // JMS Connectors
  {
    classNamePrefix: 'io.macronova.kafka.connect.jms.JmsSinkConnector',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'MacroNova',
    friendlyName: 'JMS',
    description: 'Exports messages to JMS queue',
    learnMoreLink: docsLinks.cloud.managedConnectors,
  } as const,
  {
    classNamePrefix: 'io.macronova.kafka.connect.jms.JmsSourceConnector',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'MacroNova',
    friendlyName: 'JMS',
    description: 'Imports messages from JMS queue',
    learnMoreLink: docsLinks.cloud.managedConnectors,
  } as const,

  // IBM MQ Connectors
  {
    classNamePrefix: 'com.ibm.eventstreams.connect.mqsink.MQSinkConnector',
    logo: <img alt="IBM MQ Logo" className="connectorLogo" src={IbmMqLogo} />,
    author: 'IBM Messaging',
    friendlyName: 'IBM MQ',
    description: 'Exports messages to IBM MQ queue',
    learnMoreLink: docsLinks.cloud.managedConnectors,
  } as const,
  {
    classNamePrefix: 'com.ibm.eventstreams.connect.mqsource.MQSourceConnector',
    logo: <img alt="IBM MQ Logo" className="connectorLogo" src={IbmMqLogo} />,
    author: 'IBM Messaging',
    friendlyName: 'IBM MQ',
    description: 'Imports messages from IBM MQ queue',
    learnMoreLink: docsLinks.cloud.managedConnectors,
  } as const,

  // Community Connector
  {
    classNamePrefix: 'com.github.jcustenborder.kafka.connect.twitter',
    logo: <img alt="Twitter logo" className="connectorLogo" src={TwitterLogo} />,
    author: 'Jcustenborder',
  } as const,
  {
    classNamePrefix: 'streams.kafka.connect.sink.Neo4jSinkConnector',
    logo: <img alt="Neo4j logo" className="connectorLogo" src={Neo4jLogo} />,
    author: 'Neo4j Streams',
  } as const,
  {
    classNamePrefix: 'com.github.castorm.kafka.connect.http.HttpSourceConnector',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'Cástor Rodríguez',
    friendlyName: 'HTTP',
    description: 'Imports data from HTTP services as batches or increments',
    learnMoreLink: docsLinks.cloud.managedConnectors,
  } as const,

  // Fallbacks with a very generous classname prefix (usually just the maintainers' logo)
  {
    classNamePrefix: 'io.debezium.',
    logo: <img alt="Debezium logo" className="connectorLogo" src={DebeziumLogo} />,
    author: 'Debezium',
  } as const,
  {
    classNamePrefix: 'io.confluent.',
    logo: <img alt="Confluent logo" className="connectorLogo" src={ConfluentLogo} />,
    author: 'Confluent',
  } as const,
  {
    classNamePrefix: 'com.redpanda.',
    logo: <RedpandaLogo className="connectorLogo" variant="mark" />,
    author: 'Redpanda',
  } as const,
  {
    classNamePrefix: 'org.apache.kafka.',
    logo: <img alt="Apache Software Foundation logo" className="connectorLogo" src={ApacheLogo} />,
    author: 'Apache Software Foundation',
  } as const,
];

const connectorMetadataMatchCache: {
  [className: string]: ConnectorMetadata;
} = {};

// Quick and dirty cache: if it has too many entries, remove some
function trimConnectorMetadataCache() {
  const cacheKeys = Object.keys(connectorMetadataMatchCache);
  if (cacheKeys.length > 200) {
    for (const k of cacheKeys.slice(0, 5)) {
      delete connectorMetadataMatchCache[k];
    }
  }
}

// An exact match wins over a prefix match; anything else gets the fallback icon.
function matchConnectorMetadata(className: string): ConnectorMetadata {
  return (
    connectorMetadata.find((e) => e.className && e.className === className) ??
    connectorMetadata.find((e) => e.classNamePrefix && className.startsWith(e.classNamePrefix)) ??
    fallbackConnector
  );
}

export function findConnectorMetadata(className: string): ConnectorMetadata | null {
  trimConnectorMetadataCache();

  const cached = connectorMetadataMatchCache[className];
  if (cached) {
    return cached;
  }

  const meta = matchConnectorMetadata(className);
  connectorMetadataMatchCache[className] = meta;
  return meta;
}

export function removeNamespace(className: string): string {
  if (!className) {
    return className;
  }

  const lastDot = className.lastIndexOf('.');
  if (lastDot >= 0) {
    return className.slice(lastDot + 1, undefined);
  }

  return className;
}

export function getConnectorFriendlyName(className?: string) {
  if (!className) {
    return '';
  }

  const { friendlyName } = findConnectorMetadata(className) ?? {};
  const displayName = friendlyName ?? removeNamespace(className);

  return displayName;
}
