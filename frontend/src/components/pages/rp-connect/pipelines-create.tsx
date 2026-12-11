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

import { create } from '@bufbuild/protobuf';
import { ConnectError } from '@connectrpc/connect';
import type { Monaco } from '@monaco-editor/react';
import { Link } from '@tanstack/react-router';
import { Alert, AlertDescription } from 'components/redpanda-ui/components/alert';
import { Button } from 'components/redpanda-ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from 'components/redpanda-ui/components/card';
import { Field, FieldDescription, FieldError, FieldLabel } from 'components/redpanda-ui/components/field';
import { Input } from 'components/redpanda-ui/components/input';
import { Spinner } from 'components/redpanda-ui/components/spinner';
import { Link as UILink } from 'components/redpanda-ui/components/typography';
import { AlertCircle, PlusIcon, Sparkles } from 'lucide-react';
import type { editor, IDisposable, IPosition, languages } from 'monaco-editor';
import { AnimatePresence, motion } from 'motion/react';
import { PipelineCreateSchema } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import React, { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { asyncEvent } from 'utils/async-event';
import { docsLinks } from 'utils/docs-links';
import { reportActionError, reportBackgroundError } from 'utils/toast.utils';

import { formatPipelineError } from './errors';
import { SecretsQuickAdd } from './secrets/secrets-quick-add';
import { clampTasks, cpuToTasks, MAX_TASKS, MIN_TASKS, tasksToCPU } from './tasks';
import { TemplateGalleryDialog } from './template-gallery/template-gallery-dialog';
import { getContextualVariableSyntax, REDPANDA_CONTEXTUAL_VARIABLES } from './types/constants';
import { isFeatureFlagEnabled } from '../../../runtime-config';
import { appGlobal } from '../../../state/app-global';
import { pipelinesApi, rpcnSecretManagerApi } from '../../../state/backend-api';
import { DefaultSkeleton } from '../../../utils/tsx-utils';
import { isObject } from '../../../utils/type-guards';
import { PageContent } from '../../misc/page-content';
import { PipelinesYamlEditor } from '../../misc/pipelines-yaml-editor';
import { Tabs } from '../../misc/tabs/tabs';
import { PageComponent, type PageInitHelper } from '../page';

const exampleContent = `
`;

// biome-ignore lint/complexity/noBannedTypes: empty object represents pages with no route params
class RpConnectPipelinesCreate extends PageComponent<{}> {
  initPage(p: PageInitHelper): void {
    p.title = 'Create Pipeline';
    p.addBreadcrumb('Redpanda Connect', '/connect-clusters');
    p.addBreadcrumb('Create Pipeline', '');

    this.refreshData(true);
    rpcnSecretManagerApi.refreshSecrets(true).catch(reportBackgroundError);
    appGlobal.onRefresh = () => this.refreshData(true);
  }

  refreshData(_force: boolean) {
    pipelinesApi.refreshPipelines(_force).catch(reportActionError);
  }

  render() {
    if (!pipelinesApi.pipelines) {
      return DefaultSkeleton;
    }
    return <RpConnectPipelinesCreateContent />;
  }
}

export { RpConnectPipelinesCreate };

type PipelineCreateInput = {
  configYaml: string;
  description: string;
  displayName: string;
  tasks: number;
};

/** Creates the pipeline, reports the outcome in a toast, and returns to the pipeline list on success. */
const useCreatePipeline = () => {
  const [isCreating, setIsCreating] = useState(false);

  const createPipeline = ({ configYaml, description, displayName, tasks }: PipelineCreateInput) => {
    setIsCreating(true);

    pipelinesApi
      .createPipeline(
        create(PipelineCreateSchema, {
          configYaml,
          description,
          displayName,
          resources: {
            cpuShares: (tasksToCPU(tasks) ?? '') || '0',
            memoryShares: '0', // still required by API but unused
          },
          tags: {
            __redpanda_cloud_pipeline_type: 'pipeline',
          },
        })
      )
      .then(async (r) => {
        toast.success('Pipeline created');
        const retUnits = cpuToTasks(r.response?.pipeline?.resources?.cpuShares);
        if (retUnits !== null && retUnits !== undefined && Boolean(retUnits) && tasks !== retUnits) {
          toast.warning(`Pipeline has been resized to use ${retUnits} compute units`);
        }
        await pipelinesApi.refreshPipelines(true);
        appGlobal.historyPush('/connect-clusters');
      })
      .catch((error: unknown) => {
        toast.error('Failed to create pipeline', {
          description: formatPipelineError(ConnectError.from(error)),
        });
      })
      .finally(() => {
        setIsCreating(false);
      });
  };

  return { isCreating, createPipeline };
};

const RpConnectPipelinesCreateContent = () => {
  const [fileName, setFileName] = useState('');
  const [description, setDescription] = useState('');
  const [tasks, setTasks] = useState(MIN_TASKS);
  const [editorContent, setEditorContent] = useState(exampleContent);
  const { isCreating, createPipeline } = useCreatePipeline();

  const secrets = rpcnSecretManagerApi.secrets?.map((s) => s.id) ?? [];
  const alreadyExists = (pipelinesApi.pipelines ?? []).some((x) => x.id === fileName);
  const isNameEmpty = fileName.trim().length === 0;

  return (
    <PageContent>
      <div className="my-2">
        <div className="text-body">
          For help creating your pipeline, see our{' '}
          <UILink href={docsLinks.cloud.connectQuickstart} rel="noopener noreferrer" target="_blank">
            quickstart
          </UILink>
          ,{' '}
          <UILink href={docsLinks.cloud.connectCookbooks} rel="noopener noreferrer" target="_blank">
            library of examples
          </UILink>
          , and{' '}
          <UILink href={docsLinks.cloud.connectComponentCatalog} rel="noopener noreferrer" target="_blank">
            connector catalog
          </UILink>
          .
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <Field data-invalid={alreadyExists}>
          <FieldLabel htmlFor="pipelineName" required>
            Pipeline name
          </FieldLabel>
          <Input
            className="w-[500px]"
            id="pipelineName"
            onChange={(x) => {
              setFileName(x.target.value);
            }}
            pattern="[a-zA-Z0-9_\-]+"
            placeholder="Enter a config name..."
            required
            testId="pipelineName"
            value={fileName}
          />
          {alreadyExists ? <FieldError errors={[{ message: 'Pipeline name is already in use' }]} /> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="pipelineDescription">Description</FieldLabel>
          <Input
            className="w-[500px]"
            id="pipelineDescription"
            onChange={(x) => {
              setDescription(x.target.value);
            }}
            testId="pipelineDescription"
            value={description}
          />
        </Field>
        <ComputeUnitsField onChange={setTasks} />
      </div>

      <TemplateGalleryStart
        editorContent={editorContent}
        onApplyTemplate={({ pipelineName, yaml }) => {
          setEditorContent(yaml);
          if (!fileName) {
            setFileName(pipelineName);
          }
        }}
        onRestoreYaml={setEditorContent}
      />

      <div className="mt-4">
        <PipelineEditor
          onChange={(x) => {
            setEditorContent(x);
          }}
          secrets={secrets}
          yaml={editorContent}
        />
      </div>

      <div className="flex items-center gap-4">
        <Button
          disabled={alreadyExists || isNameEmpty || isCreating}
          onClick={() => createPipeline({ configYaml: editorContent, description, displayName: fileName, tasks })}
          variant="primary"
        >
          {Boolean(isCreating) && <Spinner />}
          {isCreating ? 'Creating...' : 'Create'}
        </Button>
        <Link search={{}} to="/connect-clusters">
          <Button variant="link">Cancel</Button>
        </Link>
      </div>
    </PageContent>
  );
};

/** The compute-units field. It holds what was typed; `onChange` only ever receives a clamped value. */
const ComputeUnitsField = ({ onChange }: { onChange: (tasks: number) => void }) => {
  const [tasksDraft, setTasksDraft] = useState(String(MIN_TASKS));

  return (
    <Field className="w-[500px]">
      <FieldLabel htmlFor="pipelineTasks">Compute units</FieldLabel>
      <Input
        className="max-w-[150px]"
        id="pipelineTasks"
        max={MAX_TASKS}
        min={MIN_TASKS}
        onBlur={() => {
          setTasksDraft(String(clampTasks(tasksDraft)));
        }}
        onChange={(e) => {
          // Clamp on blur, not here: clamping per keystroke makes the field unclearable.
          setTasksDraft(e.target.value);
          onChange(clampTasks(e.target.value));
        }}
        showStepControls
        type="number"
        value={tasksDraft}
      />
      <FieldDescription>
        One compute unit is equivalent to 0.1 CPU and 400 MB of memory. This is enough to experiment with low-volume
        pipelines.
      </FieldDescription>
    </Field>
  );
};

type TemplateGalleryStartProps = {
  editorContent: string;
  onApplyTemplate: (template: { pipelineName: string; yaml: string }) => void;
  onRestoreYaml: (yaml: string) => void;
};

/** The "Start from a template" call to action, shown while the editor is empty, and the gallery it opens. */
const TemplateGalleryStart = ({ editorContent, onApplyTemplate, onRestoreYaml }: TemplateGalleryStartProps) => {
  const [isTemplateDialogOpen, setIsTemplateDialogOpen] = useState(false);

  if (!isFeatureFlagEnabled('enableRpcnTemplateGallery')) {
    return null;
  }

  return (
    <>
      <AnimatePresence>
        {editorContent.trim() === '' ? (
          <motion.div
            animate={{ opacity: 1, y: 0, scale: 1 }}
            className="mt-4"
            exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.18, ease: 'easeIn' } }}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.3, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="flex flex-wrap items-center gap-4">
              <Button
                icon={<Sparkles />}
                onClick={() => setIsTemplateDialogOpen(true)}
                testId="template-gallery-cta"
                variant="primary-dashed"
              >
                Start from a template
              </Button>
              <p className="text-body text-muted-foreground">
                Pre-paired source-and-sink patterns. Fill in a short form, or bail out anytime to keep editing YAML
                directly.
              </p>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <TemplateGalleryDialog
        onClose={(stashedYaml) => {
          if (stashedYaml !== null && stashedYaml !== undefined && stashedYaml !== '') {
            onRestoreYaml(stashedYaml);
          }
          setIsTemplateDialogOpen(false);
        }}
        onSubmit={(template) => {
          onApplyTemplate(template);
          setIsTemplateDialogOpen(false);
          toast.success('Template applied — review the YAML and click Create to deploy.');
        }}
        open={isTemplateDialogOpen}
      />
    </>
  );
};

type QuickActionsProps = {
  editorInstance: editor.IStandaloneCodeEditor | null;
  resetAutocompleteSecrets: VoidFunction;
};

const QuickActions = ({ editorInstance, resetAutocompleteSecrets }: QuickActionsProps) => {
  const [isAddSecretOpen, setIsAddSecretOpen] = useState(false);
  const openAddSecret = () => setIsAddSecretOpen(true);
  const closeAddSecret = () => setIsAddSecretOpen(false);

  if (editorInstance === null) {
    return <div className="w-full" />;
  }

  const onAddSecret = (secretNotation: string) => {
    const selection = editorInstance.getSelection();
    if (selection === null) {
      return;
    }
    const id = { major: 1, minor: 1 };
    const op = { identifier: id, range: selection, text: secretNotation, forceMoveMarkers: true };
    editorInstance.executeEdits('my-source', [op]);
    resetAutocompleteSecrets();
    closeAddSecret();
  };

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader>
          <CardTitle>Variables</CardTitle>
          <CardDescription>Add a reference to a new or existing secret value, such as a key.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={openAddSecret} variant="outline">
            <PlusIcon className="size-4" />
            Add secrets
          </Button>
        </CardContent>
      </Card>
      <SecretsQuickAdd isOpen={isAddSecretOpen} onAdd={onAddSecret} onCloseAddSecret={closeAddSecret} />
    </div>
  );
};

const registerSecretsAutocomplete = async (
  monaco: Monaco,
  setSecretAutocomplete: Dispatch<SetStateAction<IDisposable | undefined>>
) => {
  await rpcnSecretManagerApi.refreshSecrets(true);
  const secrets = rpcnSecretManagerApi.secrets || [];
  const autocomplete = monaco.languages.registerCompletionItemProvider('yaml', {
    triggerCharacters: ['$'],
    provideCompletionItems: (model: editor.ITextModel, position: IPosition) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const completeItems = secrets.map<languages.CompletionItem>((secret) => ({
        label: `{secrets.${secret.id}}`,
        kind: monaco.languages.CompletionItemKind.Variable,
        insertText: `{secrets.${secret.id}}`,
        range,
      }));
      return {
        suggestions: completeItems,
      };
    },
  });
  setSecretAutocomplete(autocomplete);
};

const registerContextualVariablesAutocomplete = (
  monaco: Monaco,
  setContextualVarsAutocomplete: Dispatch<SetStateAction<IDisposable | undefined>>
) => {
  const contextualVars = Object.values(REDPANDA_CONTEXTUAL_VARIABLES);

  const autocomplete = monaco.languages.registerCompletionItemProvider('yaml', {
    triggerCharacters: ['$', '{'],
    provideCompletionItems: (model: editor.ITextModel, position: IPosition) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions = contextualVars.map<languages.CompletionItem>((cv) => ({
        label: getContextualVariableSyntax(cv.name),
        kind: monaco.languages.CompletionItemKind.Variable,
        detail: cv.description,
        documentation: `Contextual variable: ${cv.description}`,
        insertText: getContextualVariableSyntax(cv.name),
        range,
      }));

      return { suggestions };
    },
  });

  setContextualVarsAutocomplete(autocomplete);
};

export const PipelineEditor = (p: {
  yaml: string;
  onChange?: (newYaml: string) => void;
  secrets?: string[];
  quickActions?: React.FunctionComponent;
  isDisabled?: boolean;
}) => {
  const [editorInstance, setEditorInstance] = useState<null | editor.IStandaloneCodeEditor>(null);
  const [secretAutocomplete, setSecretAutocomplete] = useState<IDisposable | undefined>(undefined);
  const [contextualVarsAutocomplete, setContextualVarsAutocomplete] = useState<IDisposable | undefined>(undefined);
  const [monaco, setMonaco] = useState<Monaco | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (secretAutocomplete) {
        // avoid duplicate secret autocomplete registration
        secretAutocomplete.dispose();
      }
      if (contextualVarsAutocomplete) {
        // avoid duplicate contextual variables autocomplete registration
        contextualVarsAutocomplete.dispose();
      }
    };
  }, [secretAutocomplete, contextualVarsAutocomplete]);

  // Monaco reads `defaultValue` only at mount, so external updates (applying a
  // template, restoring stashed YAML) must be pushed in imperatively. The guard
  // skips normal typing, where `p.yaml` already equals the editor's content.
  useEffect(() => {
    if (editorInstance && editorInstance.getValue() !== p.yaml) {
      editorInstance.setValue(p.yaml);
    }
  }, [editorInstance, p.yaml]);

  return (
    <Tabs
      tabs={[
        {
          key: 'config',
          title: 'Configuration',
          content: () => (
            <div>
              <div
                className={
                  p.isDisabled === true
                    ? 'grid min-h-[400px] grid-cols-1 gap-7'
                    : 'grid min-h-[400px] grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_300px]'
                }
              >
                <PipelinesYamlEditor
                  defaultPath="config.yaml"
                  defaultValue={p.yaml}
                  height="400px"
                  language="yaml"
                  onChange={(e) => {
                    // Propagate empty content too — clearing the editor must
                    // flip `isEditorPristine` so the template CTA can re-appear.
                    p.onChange?.(e ?? '');
                  }}
                  onMount={asyncEvent(async (editorRef, monacoInst) => {
                    setEditorInstance(editorRef);
                    setMonaco(monacoInst);
                    await registerSecretsAutocomplete(monacoInst, setSecretAutocomplete);
                    registerContextualVariablesAutocomplete(monacoInst, setContextualVarsAutocomplete);
                  }, reportActionError)}
                  options={{
                    readOnly: p.isDisabled,
                  }}
                  path="config.yaml"
                  wrapperProps={{ className: 'kowlEditor flex min-w-0 w-full' }}
                />

                {p.isDisabled !== true && (
                  <QuickActions
                    editorInstance={editorInstance}
                    resetAutocompleteSecrets={asyncEvent(async () => {
                      if (secretAutocomplete && monaco) {
                        secretAutocomplete.dispose();
                        await registerSecretsAutocomplete(monaco, setSecretAutocomplete);
                      }
                    }, reportActionError)}
                  />
                )}
              </div>

              {/* The Registry Alert renders its own icon; an icon child would paint two. */}
              {isKafkaConnectPipeline(p.yaml) && (
                <Alert icon={<AlertCircle size={16} />} variant="destructive">
                  <AlertDescription>
                    <div className="text-body">
                      This looks like a Kafka Connect configuration. For help with Redpanda Connect configurations,{' '}
                      <UILink href={docsLinks.cloud.connectQuickstart} rel="noopener noreferrer" target="_blank">
                        see our quickstart documentation
                      </UILink>
                      .
                    </div>
                  </AlertDescription>
                </Alert>
              )}
            </div>
          ),
        },
        {
          key: 'preview',
          title: 'Pipeline preview',
          content: <></>,
          disabled: true,
        },
      ]}
    />
  );
};

/** True when `value` parses as JSON carrying Kafka Connect config keys (`connector.class`, the converters, …). */
const isKafkaConnectPipeline = (value: string | undefined): boolean => {
  if (value === undefined) {
    return false;
  }
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return false;
  }

  const kafkaConfigKeys = [
    'connector.class',
    'key.converter',
    'value.converter',
    'header.converter',
    'tasks.max.enforce',
    'errors.log.enable',
  ];

  return isObject(json) && kafkaConfigKeys.some((key) => Object.hasOwn(json, key));
};
