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
import { Link } from '@tanstack/react-router';
import { Button } from 'components/redpanda-ui/components/button';
import { Field, FieldDescription, FieldError, FieldLabel } from 'components/redpanda-ui/components/field';
import { Input } from 'components/redpanda-ui/components/input';
import { Spinner } from 'components/redpanda-ui/components/spinner';
import { Link as UILink } from 'components/redpanda-ui/components/typography';
import { isFeatureFlagEnabled } from 'config';
import { Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { PipelineCreateSchema } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useState } from 'react';
import { docsLinks } from 'utils/docs-links';
import { showToast } from 'utils/toast.utils';

import { formatPipelineError } from './errors';
import { PipelineEditor } from './pipeline-editor';
import { clampTasks, cpuToTasks, MAX_TASKS, MIN_TASKS, tasksToCPU } from './tasks';
import { TemplateGalleryDialog } from './template-gallery/template-gallery-dialog';
import { appGlobal } from '../../../state/app-global';
import { pipelinesApi, rpcnSecretManagerApi } from '../../../state/backend-api';
import { DefaultSkeleton } from '../../../utils/tsx-utils';
import PageContent from '../../misc/page-content';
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
    rpcnSecretManagerApi.refreshSecrets(true);
    appGlobal.onRefresh = () => this.refreshData(true);
  }

  refreshData(_force: boolean) {
    pipelinesApi.refreshPipelines(_force);
  }

  render() {
    if (!pipelinesApi.pipelines) {
      return DefaultSkeleton;
    }
    return <RpConnectPipelinesCreateContent />;
  }
}

export default RpConnectPipelinesCreate;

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
            cpuShares: tasksToCPU(tasks) || '0',
            memoryShares: '0', // still required by API but unused
          },
          tags: {
            __redpanda_cloud_pipeline_type: 'pipeline',
          },
        })
      )
      .then(async (r) => {
        showToast({ status: 'success', title: 'Pipeline created' });
        const retUnits = cpuToTasks(r.response?.pipeline?.resources?.cpuShares);
        if (retUnits && tasks !== retUnits) {
          showToast({ status: 'warning', title: `Pipeline has been resized to use ${retUnits} compute units` });
        }
        await pipelinesApi.refreshPipelines(true);
        appGlobal.historyPush('/connect-clusters');
      })
      .catch((err: unknown) => {
        showToast({
          status: 'error',
          title: 'Failed to create pipeline',
          description: formatPipelineError(ConnectError.from(err)),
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
        <Link search={{} as never} to="/connect-clusters">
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
          if (stashedYaml) {
            onRestoreYaml(stashedYaml);
          }
          setIsTemplateDialogOpen(false);
        }}
        onSubmit={(template) => {
          onApplyTemplate(template);
          setIsTemplateDialogOpen(false);
          showToast({ status: 'success', title: 'Template applied — review the YAML and click Create to deploy.' });
        }}
        open={isTemplateDialogOpen}
      />
    </>
  );
};
