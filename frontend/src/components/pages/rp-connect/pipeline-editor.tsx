import type { Monaco } from '@monaco-editor/react';
import { Alert, AlertDescription } from 'components/redpanda-ui/components/alert';
import { Button } from 'components/redpanda-ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from 'components/redpanda-ui/components/card';
import { Link as UILink } from 'components/redpanda-ui/components/typography';
import { AlertCircle, PlusIcon } from 'lucide-react';
import type { editor, IDisposable, IPosition, languages } from 'monaco-editor';
import React, { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { docsLinks } from 'utils/docs-links';

import { SecretsQuickAdd } from './secrets/secrets-quick-add';
import { getContextualVariableSyntax, REDPANDA_CONTEXTUAL_VARIABLES } from './types/constants';
import { rpcnSecretManagerApi } from '../../../state/backend-api';
import PipelinesYamlEditor from '../../misc/pipelines-yaml-editor';
import Tabs from '../../misc/tabs/tabs';

type QuickActionsProps = {
  editorInstance: editor.IStandaloneCodeEditor | null;
  resetAutocompleteSecrets: VoidFunction;
};

const QuickActions = ({ editorInstance, resetAutocompleteSecrets }: QuickActionsProps) => {
  const [isAddSecretOpen, setIsAddSecretOpen] = useState(false);
  const openAddSecret = () => setIsAddSecretOpen(true);
  const closeAddSecret = () => setIsAddSecretOpen(false);

  if (editorInstance === null) {
    return <div className="min-w-[300px]" />;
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
      <Card size="md">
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
              <div className="flex min-h-[400px] gap-7">
                <PipelinesYamlEditor
                  defaultPath="config.yaml"
                  defaultValue={p.yaml}
                  language="yaml"
                  onChange={(e) => {
                    // Propagate empty content too — clearing the editor must
                    // flip `isEditorPristine` so the template CTA can re-appear.
                    p.onChange?.(e ?? '');
                  }}
                  onMount={async (editorRef, monacoInst) => {
                    setEditorInstance(editorRef);
                    setMonaco(monacoInst);
                    await registerSecretsAutocomplete(monacoInst, setSecretAutocomplete);
                    registerContextualVariablesAutocomplete(monacoInst, setContextualVarsAutocomplete);
                  }}
                  options={{
                    readOnly: p.isDisabled,
                  }}
                  path="config.yaml"
                />

                {!p.isDisabled && (
                  <QuickActions
                    editorInstance={editorInstance}
                    resetAutocompleteSecrets={async () => {
                      if (secretAutocomplete && monaco) {
                        secretAutocomplete.dispose();
                        await registerSecretsAutocomplete(monaco, setSecretAutocomplete);
                      }
                    }}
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
          content: null,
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
  let json: object;
  try {
    json = JSON.parse(value);
  } catch (_e) {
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

  const matchCount = kafkaConfigKeys.filter((key) => Object.keys(json).includes(key)).length;

  return matchCount > 0;
};
