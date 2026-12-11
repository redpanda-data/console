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

import { useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { FenceGuardedButton } from 'components/cluster-fence/fence-guarded-controls';
import { useClusterFenceGuard } from 'components/cluster-fence/use-cluster-fence-guard';
import { EditIcon } from 'components/icons';
import { Alert, AlertDescription, AlertTitle } from 'components/redpanda-ui/components/alert';
import { Button } from 'components/redpanda-ui/components/button';
import { SimpleCodeBlock } from 'components/redpanda-ui/components/code-block';
import { CopyButton } from 'components/redpanda-ui/components/copy-button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from 'components/redpanda-ui/components/empty';
import { Label } from 'components/redpanda-ui/components/label';
import { Separator } from 'components/redpanda-ui/components/separator';
import { Skeleton, SkeletonGroup } from 'components/redpanda-ui/components/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from 'components/redpanda-ui/components/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from 'components/redpanda-ui/components/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';
import { hoverableWhenDisabled } from 'components/ui/disabled-reason-tooltip';
import React, { useEffect, useId, useState } from 'react';
import { showToast } from 'utils/toast.utils';

import { DeleteDialog, PermanentDeleteDialog } from './modals';
import { parseSubjectContext } from './schema-context-utils';
import { SchemaRegistryCapability } from '../../../protogen/redpanda/api/console/v1alpha1/authentication_pb';
import { useGetIdentityQuery } from '../../../react-query/api/authentication';
import {
  useCreateSchemaMutation,
  useDeleteSchemaSubjectMutation,
  useDeleteSchemaVersionMutation,
  useListSchemasQuery,
  useSchemaCompatibilityQuery,
  useSchemaDetailsQuery,
  useSchemaModeQuery,
  useSchemaReferencedByQuery,
  useSchemaTypesQuery,
} from '../../../react-query/api/schema-registry';
import type { SchemaRegistrySubjectDetails, SchemaRegistryVersionedSchema } from '../../../state/rest-interfaces';
import { uiState } from '../../../state/ui-state';
import { decodeURIComponentPercents, encodeURIComponentPercents } from '../../../utils/utils';
import { KowlDiffEditor } from '../../misc/kowl-editor';
import PageContent from '../../misc/page-content';
import { SingleSelect } from '../../misc/select';
import { SmallStat } from '../../misc/small-stat';

const routeApi = getRouteApi('/schema-registry/subjects/$subjectName/');

function reportNavigationError(error: unknown) {
  showToast({ status: 'error', title: 'Failed to navigate', description: String(error) });
}

function requestedVersionNumber(versionParam: string | undefined) {
  return versionParam && versionParam !== 'latest' && !Number.isNaN(Number(versionParam)) ? Number(versionParam) : null;
}

function useSchemaRegistryPermissions() {
  const { data: userData } = useGetIdentityQuery();
  const capabilities = userData?.permissions?.schemaRegistry;
  return {
    canManageSchemaRegistry: capabilities?.includes(SchemaRegistryCapability.WRITE),
    canCreateSchemas: capabilities?.includes(SchemaRegistryCapability.WRITE),
    canDeleteSchemas: capabilities?.includes(SchemaRegistryCapability.DELETE),
  };
}

function useSchemaDetailsRoute(subjectNameProp: string) {
  const { subjectName: subjectNameParam } = routeApi.useParams();
  const navigate = useNavigate({ from: '/schema-registry/subjects/$subjectName/' });
  const search = routeApi.useSearch();

  const subjectNameRaw = decodeURIComponentPercents(subjectNameProp || subjectNameParam || '');
  const version = requestedVersionNumber(search.version) ?? 'latest';

  useEffect(() => {
    const parsed = parseSubjectContext(subjectNameRaw);
    uiState.pageTitle = subjectNameRaw;
    uiState.pageBreadcrumbs = [
      { title: 'Schema Registry', linkTo: '/schema-registry' },
      {
        title: subjectNameRaw,
        titleNode:
          parsed.context === 'default' ? undefined : (
            <>
              <span className="text-disabled">:.{parsed.context}:</span>
              {parsed.displayName}
            </>
          ),
        linkTo: `/schema-registry/${encodeURIComponent(subjectNameRaw)}?version=${version}`,
        options: {
          canBeTruncated: true,
          canBeCopied: true,
        },
      },
    ];
  }, [subjectNameRaw, version]);

  useEffect(() => {
    if (!search.version) {
      navigate({ search: { version: 'latest' }, replace: true }).catch(reportNavigationError);
    }
  }, [search.version, navigate]);

  return { subjectNameRaw, subjectNameEncoded: encodeURIComponent(subjectNameRaw), navigate };
}

function useSubjectDetailsData(subjectNameRaw: string) {
  const { data: schemaSubjects } = useListSchemasQuery();
  const { data: subject, isLoading: isLoadingSubject } = useSchemaDetailsQuery(subjectNameRaw);
  useSchemaCompatibilityQuery();
  useSchemaModeQuery();
  useSchemaTypesQuery();
  return {
    subject,
    isLoadingSubject,
    isSoftDeleted: schemaSubjects?.find((x) => x.name === subjectNameRaw)?.isSoftDeleted,
  };
}

function useSubjectDeletion(subjectNameRaw: string) {
  const navigate = useNavigate({ from: '/schema-registry/subjects/$subjectName/' });
  const deleteSubjectMutation = useDeleteSchemaSubjectMutation();
  const [subjectDeleteKind, setSubjectDeleteKind] = useState<'soft' | 'permanent' | null>(null);

  const executeDeleteSubject = (permanent: boolean) => {
    deleteSubjectMutation.mutate(
      { subjectName: subjectNameRaw, permanent },
      {
        onSuccess: () => {
          showToast({ status: 'success', title: permanent ? 'Subject permanently deleted' : 'Subject soft-deleted' });
          if (permanent) {
            navigate({ to: '/schema-registry' }).catch(reportNavigationError);
          }
        },
        onError: (err) => {
          showToast({
            status: 'error',
            title: permanent ? 'Failed to permanently delete subject' : 'Failed to soft-delete subject',
            description: String(err),
          });
        },
      }
    );
  };

  return { subjectDeleteKind, setSubjectDeleteKind, executeDeleteSubject };
}

const SchemaDetailsView: React.FC<{ subjectName: string }> = ({ subjectName: subjectNameProp }) => {
  const { subjectNameRaw, subjectNameEncoded, navigate } = useSchemaDetailsRoute(subjectNameProp);
  const { subject, isLoadingSubject, isSoftDeleted } = useSubjectDetailsData(subjectNameRaw);
  const { canManageSchemaRegistry, canCreateSchemas, canDeleteSchemas } = useSchemaRegistryPermissions();
  const { subjectDeleteKind, setSubjectDeleteKind, executeDeleteSubject } = useSubjectDeletion(subjectNameRaw);
  // WARNING: Keep the permission explanation when access is already denied; show the fence reason only when the fence is the blocker.
  const editSchemasReason = useClusterFenceGuard().reasonFor('editSchemas');
  const addVersionFencedReason = canCreateSchemas === false ? undefined : editSchemasReason;
  const deleteSubjectFencedReason = canDeleteSchemas === false ? undefined : editSchemasReason;

  if (isLoadingSubject || !subject) {
    return (
      <PageContent>
        <SkeletonGroup direction="vertical" spacing="lg">
          <Skeleton variant="heading" width="lg" />
          <Skeleton variant="text" width="full" />
          <Skeleton size="xl" width="full" />
        </SkeletonGroup>
      </PageContent>
    );
  }

  return (
    <PageContent key="b">
      <div className="flex items-center gap-4">
        <SmallStat title="Format">{subject.type}</SmallStat>
        <Separator className="h-[2ch]" orientation="vertical" />

        <SmallStat title="Mode">
          <div className="flex items-center gap-1">
            {subject.mode}
            {canManageSchemaRegistry !== false && (
              <FenceGuardedButton
                action="editSchemas"
                data-testid="schema-details-edit-mode-icon"
                onClick={() =>
                  navigate({
                    to: '/schema-registry/subjects/$subjectName/edit-mode',
                    params: { subjectName: subjectNameEncoded },
                  })
                }
                size="icon-xs"
                variant="ghost"
              >
                <EditIcon />
              </FenceGuardedButton>
            )}
          </div>
        </SmallStat>
        <Separator className="h-[2ch]" orientation="vertical" />

        <SmallStat title="Compatibility">
          <div className="flex items-center gap-1">
            {subject.compatibility}
            {canManageSchemaRegistry !== false && (
              <FenceGuardedButton
                action="editSchemas"
                data-testid="schema-details-edit-compatibility-icon"
                onClick={() =>
                  navigate({
                    to: '/schema-registry/subjects/$subjectName/edit-compatibility',
                    params: { subjectName: subjectNameEncoded },
                  })
                }
                size="icon-xs"
                variant="ghost"
              >
                <EditIcon />
              </FenceGuardedButton>
            )}
          </div>
        </SmallStat>
        <Separator className="h-[2ch]" orientation="vertical" />

        <SmallStat title="Active Versions">
          {subject.schemas.count((x: { isSoftDeleted?: boolean }) => !x.isSoftDeleted)}
        </SmallStat>
      </div>
      <div className="flex gap-2">
        <Tooltip>
          <TooltipTrigger
            render={hoverableWhenDisabled(
              addVersionFencedReason,
              <Button
                data-testid="schema-details-add-version-btn"
                disabled={canCreateSchemas === false || Boolean(addVersionFencedReason)}
                onClick={() =>
                  navigate({
                    to: '/schema-registry/subjects/$subjectName/add-version',
                    params: { subjectName: subjectNameEncoded },
                  })
                }
                variant="outline"
              >
                Add new version
              </Button>
            )}
          />
          {canCreateSchemas === false && (
            <TooltipContent side="top">You don't have the 'canCreateSchemas' permission</TooltipContent>
          )}
          {addVersionFencedReason ? <TooltipContent side="top">{addVersionFencedReason}</TooltipContent> : null}
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={hoverableWhenDisabled(
              deleteSubjectFencedReason,
              <Button
                data-testid="schema-details-delete-subject-btn"
                disabled={canDeleteSchemas === false || Boolean(deleteSubjectFencedReason)}
                onClick={() => setSubjectDeleteKind(isSoftDeleted ? 'permanent' : 'soft')}
                variant="outline"
              >
                Delete subject
              </Button>
            )}
          />
          {canDeleteSchemas === false && (
            <TooltipContent side="top">You don't have the 'canDeleteSchemas' permission</TooltipContent>
          )}
          {deleteSubjectFencedReason ? <TooltipContent side="top">{deleteSubjectFencedReason}</TooltipContent> : null}
        </Tooltip>
      </div>
      <Tabs data-testid="schema-details-tabs" defaultValue="definition">
        <TabsList variant="underline">
          <TabsTrigger value="definition">Definition</TabsTrigger>
          <TabsTrigger value="diff">Version diff</TabsTrigger>
        </TabsList>
        <TabsContent value="definition">
          <SubjectDefinition subject={subject} />
        </TabsContent>
        <TabsContent value="diff">
          <VersionDiff subject={subject} />
        </TabsContent>
      </Tabs>
      <DeleteDialog
        onConfirm={() => executeDeleteSubject(false)}
        onOpenChange={(open) => {
          if (!open) {
            setSubjectDeleteKind(null);
          }
        }}
        open={subjectDeleteKind === 'soft'}
        schemaVersionName={subjectNameRaw}
      />
      <PermanentDeleteDialog
        onConfirm={() => executeDeleteSubject(true)}
        onOpenChange={(open) => {
          if (!open) {
            setSubjectDeleteKind(null);
          }
        }}
        open={subjectDeleteKind === 'permanent'}
        schemaVersionName={subjectNameRaw}
      />
    </PageContent>
  );
};

export function schemaTypeToCodeBlockLanguage(type: string) {
  const lower = type.toLowerCase();
  switch (lower) {
    case 'json':
    case 'avro':
      return 'json';
    default:
      return 'protobuf';
  }
}

export function getFormattedSchemaText(schema: SchemaRegistryVersionedSchema) {
  const lower = schema.type.toLowerCase();
  if (lower === 'avro' || lower === 'json') {
    return JSON.stringify(JSON.parse(schema.schema), undefined, 4);
  }
  return schema.schema;
}

function schemaVersionDefaults(subjectData: SchemaRegistrySubjectDetails, queryVersion: string | undefined) {
  const versionNumber = requestedVersionNumber(queryVersion);

  const fallbackVersion =
    subjectData.latestActiveVersion === -1 ? subjectData.schemas.last()?.version : subjectData.latestActiveVersion;

  const requestedVersionExists = versionNumber ? subjectData.schemas.some((s) => s.version === versionNumber) : true;

  const defaultVersion =
    versionNumber && requestedVersionExists
      ? versionNumber
      : (fallbackVersion ?? subjectData.versions[0]?.version ?? 1);
  return { versionNumber, fallbackVersion, requestedVersionExists, defaultVersion };
}

function correctedSelectedVersion(p: {
  queryVersion: string | undefined;
  selectedVersion: number;
  hasSchema: boolean;
  fallbackVersion: number | undefined;
  defaultVersion: number;
}) {
  if (!p.hasSchema && p.selectedVersion !== p.defaultVersion) {
    return p.defaultVersion;
  }
  if (p.queryVersion === 'latest' && p.fallbackVersion && p.selectedVersion !== p.fallbackVersion) {
    return p.fallbackVersion;
  }
  return null;
}

function useMissingVersionRedirect({
  versionNumber,
  requestedVersionExists,
  fallbackVersion,
}: ReturnType<typeof schemaVersionDefaults>) {
  const navigate = useNavigate({ from: '/schema-registry/subjects/$subjectName/' });
  useEffect(() => {
    if (versionNumber && !requestedVersionExists) {
      showToast({
        status: 'warning',
        title: `Version ${versionNumber} not found`,
        description: `Showing version ${fallbackVersion} instead`,
      });
      navigate({ search: { version: String(fallbackVersion) }, replace: true }).catch(reportNavigationError);
    }
  }, [versionNumber, requestedVersionExists, fallbackVersion, navigate]);
}

function useSelectedSchemaVersion(subjectData: SchemaRegistrySubjectDetails) {
  const navigate = useNavigate({ from: '/schema-registry/subjects/$subjectName/' });
  const queryVersion = routeApi.useSearch().version;
  const defaults = schemaVersionDefaults(subjectData, queryVersion);
  const [selectedVersion, setSelectedVersion] = useState(defaults.defaultVersion);
  useMissingVersionRedirect(defaults);

  const schema = subjectData.schemas.first((x) => x.version === selectedVersion);
  const corrected = correctedSelectedVersion({ ...defaults, queryVersion, selectedVersion, hasSchema: !!schema });
  if (corrected !== null) {
    setSelectedVersion(corrected);
  }

  return {
    schema,
    selectedVersion,
    setSelectedVersion,
    selectVersion: (value: number) => {
      navigate({ search: { version: String(value) } }).catch(reportNavigationError);
      setSelectedVersion(value);
    },
  };
}

function useSchemaVersionActions(
  subjectData: SchemaRegistrySubjectDetails,
  schema: SchemaRegistryVersionedSchema,
  setSelectedVersion: (version: number) => void
) {
  const navigate = useNavigate({ from: '/schema-registry/subjects/$subjectName/' });
  const queryClient = useQueryClient();
  const deleteVersionMutation = useDeleteSchemaVersionMutation();
  const createSchemaMutation = useCreateSchemaMutation();
  const [versionDeleteKind, setVersionDeleteKind] = useState<'soft' | 'permanent' | null>(null);

  const executePermanentDelete = () => {
    deleteVersionMutation.mutate(
      { subjectName: subjectData.name, version: schema.version, permanent: true },
      {
        onSuccess: async () => {
          showToast({ status: 'success', title: 'Schema version permanently deleted' });

          await queryClient.invalidateQueries({
            queryKey: ['schemaRegistry', 'subjects', subjectData.name, 'details'],
          });
          const newDetails = queryClient.getQueryData<SchemaRegistrySubjectDetails>([
            'schemaRegistry',
            'subjects',
            subjectData.name,
            'details',
          ]);

          if (newDetails?.latestActiveVersion) {
            setSelectedVersion(newDetails.latestActiveVersion);
          } else {
            navigate({ to: '/schema-registry' }).catch(reportNavigationError);
          }
        },
        onError: (err) => {
          showToast({
            status: 'error',
            title: 'Failed to permanently delete schema version',
            description: String(err),
          });
        },
      }
    );
  };

  const handleRecover = () => {
    createSchemaMutation.mutate(
      {
        subjectName: subjectData.name,
        schemaType: schema.type,
        schema: schema.schema,
        references: schema.references,
      },
      {
        onSuccess: (result) => {
          showToast({
            status: 'success',
            title: `Schema ${subjectData.name} ${schema.version} has been recovered`,
            description: `Schema ID: ${result.id}`,
          });

          navigate({
            to: '/schema-registry/subjects/$subjectName',
            params: { subjectName: encodeURIComponent(subjectData.name) },
            search: { version: 'latest' },
          }).catch(reportNavigationError);
        },
        onError: (err) => {
          showToast({
            status: 'error',
            title: `Failed to recover schema ${subjectData.name} ${schema.version}`,
            description: String(err),
          });
        },
      }
    );
  };

  const executeSoftDelete = () => {
    deleteVersionMutation.mutate(
      { subjectName: subjectData.name, version: schema.version, permanent: false },
      {
        onSuccess: () => {
          showToast({
            status: 'success',
            title: 'Schema version deleted',
            description: 'You can recover or permanently delete it.',
          });
        },
        onError: (err) => {
          showToast({ status: 'error', title: 'Failed to delete schema version', description: String(err) });
        },
      }
    );
  };

  return { versionDeleteKind, setVersionDeleteKind, executePermanentDelete, handleRecover, executeSoftDelete };
}

const SubjectDefinition = (p: { subject: SchemaRegistrySubjectDetails }) => {
  const { schema, selectedVersion, setSelectedVersion, selectVersion } = useSelectedSchemaVersion(p.subject);

  if (!schema) {
    return null;
  }

  return (
    <SubjectVersionDefinition
      onVersionChange={selectVersion}
      schema={schema}
      selectedVersion={selectedVersion}
      setSelectedVersion={setSelectedVersion}
      subjectData={p.subject}
    />
  );
};

const SchemaGuid = ({ guid, testId }: { guid: string | undefined; testId: string }) => {
  if (!guid) {
    return null;
  }
  return (
    <div className="ml-4 flex min-h-9 min-w-0 items-center gap-1" data-testid={testId}>
      <span>GUID:</span>
      <span className="font-mono text-sm break-all">{guid}</span>
      <Tooltip>
        <TooltipTrigger
          render={<CopyButton aria-label="Copy schema GUID" content={guid} size="icon" variant="ghost" />}
        />
        <TooltipContent side="top">Copy schema GUID</TooltipContent>
      </Tooltip>
    </div>
  );
};

const SubjectVersionDefinition = ({
  subjectData,
  schema,
  selectedVersion,
  setSelectedVersion,
  onVersionChange,
}: {
  subjectData: SchemaRegistrySubjectDetails;
  schema: SchemaRegistryVersionedSchema;
  selectedVersion: number;
  setSelectedVersion: (version: number) => void;
  onVersionChange: (version: number) => void;
}) => {
  const { canCreateSchemas, canDeleteSchemas } = useSchemaRegistryPermissions();
  const { versionDeleteKind, setVersionDeleteKind, executePermanentDelete, handleRecover, executeSoftDelete } =
    useSchemaVersionActions(subjectData, schema, setSelectedVersion);
  const versionSelectId = useId();
  const editSchemasReason = useClusterFenceGuard().reasonFor('editSchemas');
  const recoverFencedReason = canCreateSchemas === false ? undefined : editSchemasReason;
  const deleteVersionFencedReason = canDeleteSchemas === false ? undefined : editSchemasReason;

  return (
    <div className="flex gap-10">
      <div className="flex min-w-0 grow flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={versionSelectId}>Version</Label>
            <div className="w-[200px]">
              <SingleSelect
                data-testid="schema-definition-version-select"
                id={versionSelectId}
                isDisabled={subjectData.versions.length === 0}
                onChange={onVersionChange}
                options={subjectData.versions.map((v) => ({
                  value: v.version,
                  label:
                    String(v.version) +
                    (v.isSoftDeleted ? ' (soft-deleted)' : '') +
                    (subjectData.versions.at(-1) === v ? ' (latest)' : ''),
                }))}
                value={selectedVersion}
              />
            </div>
          </div>
          <div className="ml-4 flex h-9 items-center whitespace-nowrap" data-testid="schema-definition-schema-id">
            Schema ID: {schema.id}
          </div>
          <SchemaGuid guid={schema.guid} testId="schema-definition-schema-guid" />

          {schema.isSoftDeleted ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={hoverableWhenDisabled(
                    deleteVersionFencedReason,
                    <Button
                      className="ml-auto"
                      data-testid="schema-definition-permanent-delete-btn"
                      disabled={canDeleteSchemas === false || Boolean(deleteVersionFencedReason)}
                      onClick={() => setVersionDeleteKind('permanent')}
                      variant="outline"
                    >
                      Permanent delete
                    </Button>,
                    'ml-auto'
                  )}
                />
                {canDeleteSchemas === false && (
                  <TooltipContent side="top">You don't have the 'canDeleteSchemas' permission</TooltipContent>
                )}
                {deleteVersionFencedReason ? (
                  <TooltipContent side="top">{deleteVersionFencedReason}</TooltipContent>
                ) : null}
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={hoverableWhenDisabled(
                    recoverFencedReason,
                    <Button
                      data-testid="schema-definition-recover-btn"
                      disabled={canCreateSchemas === false || Boolean(recoverFencedReason)}
                      onClick={handleRecover}
                      variant="outline"
                    >
                      Recover
                    </Button>
                  )}
                />
                {canCreateSchemas === false && (
                  <TooltipContent side="top">You don't have the 'canCreateSchemas' permission</TooltipContent>
                )}
                {recoverFencedReason ? <TooltipContent side="top">{recoverFencedReason}</TooltipContent> : null}
              </Tooltip>
            </>
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={hoverableWhenDisabled(
                  deleteVersionFencedReason,
                  <Button
                    className="ml-auto"
                    data-testid="schema-definition-delete-version-btn"
                    disabled={canDeleteSchemas === false || Boolean(deleteVersionFencedReason)}
                    onClick={() => setVersionDeleteKind('soft')}
                    variant="outline"
                  >
                    Delete
                  </Button>,
                  'ml-auto'
                )}
              />
              {canDeleteSchemas === false && (
                <TooltipContent side="top">You don't have the 'canDeleteSchemas' permission</TooltipContent>
              )}
              {deleteVersionFencedReason ? (
                <TooltipContent side="top">{deleteVersionFencedReason}</TooltipContent>
              ) : null}
            </Tooltip>
          )}
        </div>

        {Boolean(schema.isSoftDeleted) && (
          <Alert data-testid="schema-definition-soft-deleted-alert" variant="warning">
            <AlertTitle>Soft-deleted schema</AlertTitle>
            <AlertDescription>
              This schema has been soft-deleted. It is still required by other schemas. It remains readable.
            </AlertDescription>
          </Alert>
        )}

        <SimpleCodeBlock
          className="my-4"
          code={getFormattedSchemaText(schema)}
          language={schemaTypeToCodeBlockLanguage(schema.type)}
          testId="schema-definition-code-block"
          width="full"
        />
      </div>
      <div>
        <SchemaReferences schema={schema} subject={subjectData} />
      </div>
      <DeleteDialog
        onConfirm={executeSoftDelete}
        onOpenChange={(open) => {
          if (!open) {
            setVersionDeleteKind(null);
          }
        }}
        open={versionDeleteKind === 'soft'}
        schemaVersionName={`${subjectData.name} version ${schema.version}`}
      />
      <PermanentDeleteDialog
        onConfirm={executePermanentDelete}
        onOpenChange={(open) => {
          if (!open) {
            setVersionDeleteKind(null);
          }
        }}
        open={versionDeleteKind === 'permanent'}
        schemaVersionName={`${subjectData.name} version ${schema.version}`}
      />
    </div>
  );
};

function useDiffSide(subject: SchemaRegistrySubjectDetails, initialVersion: number) {
  const [selectedVersion, setSelectedVersion] = useState(initialVersion);
  const schema = subject.schemas.first((x) => x.version === selectedVersion);
  const selectId = useId();
  if (!schema) {
    setSelectedVersion(subject.versions[0]?.version ?? 1);
  }
  return { selectedVersion, setSelectedVersion, schema, selectId };
}

const VersionDiff = (p: { subject: SchemaRegistrySubjectDetails }) => {
  const subject = p.subject;

  const defaultVersionLeft = subject.versions[0]?.version ?? 1;
  const defaultVersionRight =
    subject.latestActiveVersion === -1 ? defaultVersionLeft : (subject.latestActiveVersion ?? defaultVersionLeft);

  const {
    selectedVersion: selectedVersionLeft,
    setSelectedVersion: setSelectedVersionLeft,
    schema: schemaLeft,
    selectId: selectIdLeft,
  } = useDiffSide(subject, defaultVersionLeft);
  const {
    selectedVersion: selectedVersionRight,
    setSelectedVersion: setSelectedVersionRight,
    schema: schemaRight,
    selectId: selectIdRight,
  } = useDiffSide(subject, defaultVersionRight);

  if (!(schemaLeft && schemaRight)) {
    return null;
  }

  return (
    <div className="flex flex-col gap-10">
      <div className="grid min-w-0 grid-cols-2 gap-4">
        <div className="w-full">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={selectIdLeft}>Version</Label>
              <div className="w-[200px]">
                <SingleSelect
                  data-testid="schema-diff-version-left-select"
                  id={selectIdLeft}
                  isDisabled={subject.versions.length === 0}
                  onChange={(value) => {
                    setSelectedVersionLeft(value);
                  }}
                  options={subject.versions.map((v) => ({
                    value: v.version,
                    label:
                      String(v.version) +
                      (v.isSoftDeleted ? ' (soft-deleted)' : '') +
                      (subject.versions.at(-1) === v ? ' (latest)' : ''),
                  }))}
                  value={selectedVersionLeft}
                />
              </div>
            </div>
            <div className="ml-4 flex h-9 items-center whitespace-nowrap" data-testid="schema-diff-schema-id-left">
              Schema ID: {schemaLeft.id}
            </div>
            <SchemaGuid guid={schemaLeft.guid} testId="schema-diff-schema-guid-left" />
          </div>
        </div>

        <div className="w-full">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={selectIdRight}>Version</Label>
              <div className="w-[200px]">
                <SingleSelect
                  data-testid="schema-diff-version-right-select"
                  id={selectIdRight}
                  isDisabled={subject.versions.length === 0}
                  onChange={(value) => {
                    setSelectedVersionRight(value);
                  }}
                  options={subject.versions.map((v) => ({
                    value: v.version,
                    label:
                      String(v.version) +
                      (v.isSoftDeleted ? ' (soft-deleted)' : '') +
                      (subject.versions.at(-1) === v ? ' (latest)' : ''),
                  }))}
                  value={selectedVersionRight}
                />
              </div>
            </div>
            <div className="ml-4 flex h-9 items-center whitespace-nowrap" data-testid="schema-diff-schema-id-right">
              Schema ID: {schemaRight.id}
            </div>
            <SchemaGuid guid={schemaRight.guid} testId="schema-diff-schema-guid-right" />
          </div>
        </div>
      </div>

      <KowlDiffEditor
        data-testid="schema-diff-editor"
        height="800px"
        language={schemaTypeToCodeBlockLanguage(schemaLeft.type)}
        modified={getFormattedSchemaText(schemaRight)}
        options={{
          readOnly: true,
        }}
        original={getFormattedSchemaText(schemaLeft)}
      />
    </div>
  );
};

const SchemaMetadataSection = ({ schema }: { schema: SchemaRegistryVersionedSchema }) => {
  const metadata = schema.metadata;
  const properties = metadata?.properties;
  const hasProperties = properties && Object.keys(properties).length > 0;

  return (
    <>
      <h3 className="mt-20 text-heading-md font-bold" data-testid="schema-metadata-heading">
        Metadata
      </h3>
      <p className="mb-4">Metadata associated with this schema version.</p>

      <p className="mb-3 font-bold">Properties</p>

      {hasProperties ? (
        <Table testId="schema-metadata-properties">
          <TableHeader>
            <TableRow>
              <TableHead width="sm">Key</TableHead>
              <TableHead>Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.entries(properties).map(([key, value]) => (
              <TableRow key={key}>
                <TableCell weight="semibold">{key}</TableCell>
                <TableCell>{value}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No properties</EmptyTitle>
            <EmptyDescription>No properties defined for this schema version.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
};

const SchemaReferences = (p: { subject: SchemaRegistrySubjectDetails; schema: SchemaRegistryVersionedSchema }) => {
  const { subject, schema } = p;
  const version = schema.version;

  const { data: referencedByData } = useSchemaReferencedByQuery(subject.name, version);

  return (
    <>
      <SchemaMetadataSection schema={schema} />

      <h3 className="mt-20 text-heading-md font-bold" data-testid="schema-references-heading">
        References
      </h3>
      <p className="mb-6">Schemas that are required by this version.</p>

      {schema.references.length > 0 ? (
        <ul className="list-disc pl-5" data-testid="schema-references-list">
          {schema.references.map((ref) => {
            const parsed = parseSubjectContext(ref.subject);
            return (
              <li key={ref.name + ref.subject + ref.version}>
                <Link
                  data-testid={`schema-reference-link-${ref.subject}`}
                  params={{ subjectName: encodeURIComponentPercents(ref.subject) }}
                  search={{ version: String(ref.version) }}
                  to="/schema-registry/subjects/$subjectName"
                >
                  {parsed.context !== 'default' && <span className="text-disabled">:.{parsed.context}:</span>}
                  {parsed.displayName}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>This schema has no references.</p>
      )}

      <h3 className="mt-20 text-heading-md font-bold" data-testid="schema-referenced-by-heading">
        Referenced By
      </h3>
      <p className="mb-6">Schemas that reference this version.</p>

      {referencedByData && referencedByData.length > 0 ? (
        <ul className="list-disc pl-5" data-testid="schema-referenced-by-list">
          {referencedByData
            .flatMap((x) => x.usages)
            .map((ref) => {
              const parsed = parseSubjectContext(ref.subject);
              return (
                <li key={ref.subject + ref.version}>
                  <Link
                    data-testid={`schema-referenced-by-link-${ref.subject}`}
                    params={{ subjectName: encodeURIComponentPercents(ref.subject) }}
                    search={{ version: String(ref.version) }}
                    to="/schema-registry/subjects/$subjectName"
                  >
                    {parsed.context !== 'default' && <span className="text-disabled">:.{parsed.context}:</span>}
                    {parsed.displayName}
                  </Link>
                </li>
              );
            })}
        </ul>
      ) : (
        <p>This schema has no incoming references.</p>
      )}
    </>
  );
};

/**
 * Reads the shared compatibility, mode, and schema-type caches. Selects a valid linked version or falls back to the latest active version.
 */
export default SchemaDetailsView;
