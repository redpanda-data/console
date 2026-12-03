import { CheckIcon } from 'components/icons';
import { TonedIcon } from 'components/pages/shared/toned-icon';
import { Badge } from 'components/redpanda-ui/components/badge';
import { Dropzone, DropzoneContent, DropzoneEmptyState } from 'components/redpanda-ui/components/dropzone';
import { UploadCloud } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';

const CERTIFICATE_ACCEPT = {
  'application/x-pem-file': ['.pem'],
  'application/x-x509-ca-cert': ['.crt', '.cer'],
  'application/pkix-cert': ['.crt', '.cer'],
  'application/x-pkcs12': ['.key'],
};

export const ConfiguredBadge = () => (
  <Badge size="sm" tone="success" variant="subtle">
    Configured
  </Badge>
);

/** A check glyph and a file name, for a certificate that is already in place. */
export const UploadedFileName = ({ children }: { children: React.ReactNode }) => (
  <span className="flex w-full items-center gap-2">
    <span className="flex shrink-0">
      <TonedIcon className="h-4 w-4" icon={CheckIcon} tone="success" />
    </span>
    <span className="flex-1 truncate text-left font-medium text-foreground">{children}</span>
  </span>
);

type CertificateUploadRowProps = {
  /** Overlaid on the row's trailing edge, such as a remove button. It must stop click propagation. */
  action?: React.ReactNode;
  /** Name of the uploaded file. When set, the row shows it in place of the upload prompt. */
  fileName?: string;
  onDrop: (files: File[]) => void;
  onError?: (error: Error) => void;
  testId: string;
};

/** A PEM upload target laid out as a single row: the upload prompt, or the uploaded file's name. */
export const CertificateUploadRow = ({ action, fileName, onDrop, onError, testId }: CertificateUploadRowProps) => {
  // Dropzone keeps a rejected drop until the next accepted one. Remount it when the file is removed, so the
  // rejection doesn't outlive the file it would have replaced.
  const [removals, setRemovals] = useState(0);
  const [shownFileName, setShownFileName] = useState(fileName);
  if (shownFileName !== fileName) {
    setShownFileName(fileName);
    if (!fileName) {
      setRemovals(removals + 1);
    }
  }

  return (
    // Dropzone's wrapper is `contents`, so its upload button and rejection message are items of this grid. `action`
    // shares the button's cell, which keeps it centred on the button while a rejection shows below.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <Dropzone
        accept={CERTIFICATE_ACCEPT}
        className="contents [&>button]:col-start-1 [&>button]:row-start-1 [&>button]:flex-row! [&>button]:justify-start!"
        key={removals}
        maxFiles={1}
        onDrop={onDrop}
        onError={onError}
        // Dropzone picks empty or filled rendering from src. A placeholder File is enough for
        // DropzoneContent to render — the real PEM bytes live in form state.
        src={fileName ? [new File([], fileName)] : undefined}
        testId={testId}
        variant={fileName ? 'primary-outline' : 'outline'}
      >
        <DropzoneEmptyState className="my-0! w-full! flex-row! items-center! justify-start!">
          <span className="flex w-full items-center gap-2 text-muted-foreground">
            <UploadCloud className="h-4 w-4 shrink-0" />
            <span className="flex-1 text-left">Upload file</span>
          </span>
        </DropzoneEmptyState>
        <DropzoneContent>
          <UploadedFileName>{fileName}</UploadedFileName>
        </DropzoneContent>
      </Dropzone>
      {action ? (
        <div className="z-10 col-start-1 row-start-1 mr-2 flex items-center self-center justify-self-end">{action}</div>
      ) : null}
    </div>
  );
};
