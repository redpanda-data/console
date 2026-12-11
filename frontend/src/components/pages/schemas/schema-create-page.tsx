/**
 * Copyright 2022 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { SchemaCreatePageContent } from './schema-create';
import { appGlobal } from '../../../state/app-global';
import { PageComponent, type PageInitHelper } from '../page';

/**
 * Supports the formats reported by the Registry, offering JSON only when supported. Required errors appear after interaction and registration opens the created subject.
 */
export class SchemaCreatePage extends PageComponent<{ contextName?: string }> {
  initPage(p: PageInitHelper) {
    p.title = 'Create schema';
    p.addBreadcrumb('Schema Registry', '/schema-registry');
    const contextName = this.props.contextName ? decodeURIComponent(this.props.contextName) : undefined;
    if (contextName) {
      p.addBreadcrumb('Create schema', `/schema-registry/contexts/${encodeURIComponent(contextName)}/create`);
    } else {
      p.addBreadcrumb('Create schema', '/schema-registry/create');
    }
    this.refreshData(true);
    appGlobal.onRefresh = () => this.refreshData(true);
  }

  refreshData(force?: boolean) {
    this.api.refreshSchemaSubjects(force);
    this.api.refreshTopics(force);
  }

  render() {
    return (
      <SchemaCreatePageContent
        contextName={this.props.contextName ? decodeURIComponent(this.props.contextName) : undefined}
      />
    );
  }
}
