import { Button } from 'components/redpanda-ui/components/button';
import { PlusIcon } from 'lucide-react';
import { memo } from 'react';

import { getConnectorTypeProps } from './connector-badges';
import type { ConnectComponentType } from '../types/schema';

const allowedConnectorTypes: ConnectComponentType[] = ['processor', 'cache', 'buffer'];

const SCANNER_SUPPORTED_INPUTS = ['aws_s3', 'gcp_cloud_storage', 'azure_blob_storage'];

const AddConnectorButton = ({
  type,
  onClick,
}: {
  type: ConnectComponentType;
  onClick: (type: ConnectComponentType) => void;
}) => {
  const { text, icon } = getConnectorTypeProps(type);
  return (
    <Button className="max-w-fit" icon={<PlusIcon />} onClick={() => onClick(type)} size="xs" variant="outline">
      {icon}
      {text}
    </Button>
  );
};

export const AddConnectorsCard = memo(
  // Inputs and outputs are added from the structure tree.
  ({
    onAddConnector,
    editorContent,
  }: {
    onAddConnector: (type: ConnectComponentType) => void;
    editorContent?: string;
  }) => {
    const inputSupportsScanner = editorContent
      ? SCANNER_SUPPORTED_INPUTS.some((inputType) => {
          // Match input: <inputType>: pattern
          const regex = new RegExp(`input:\\s*\n\\s*${inputType}:`);
          return regex.test(editorContent);
        })
      : false;

    return (
      <div className="border-t !border-border p-4">
        <div className="flex flex-col gap-2">
          <h5 className="mb-2 text-heading-xs text-muted-foreground">Connectors</h5>
          <div className="flex flex-wrap gap-2">
            {allowedConnectorTypes.map((connectorType) => (
              <AddConnectorButton key={connectorType} onClick={onAddConnector} type={connectorType} />
            ))}
            {Boolean(inputSupportsScanner) && <AddConnectorButton onClick={onAddConnector} type="scanner" />}
          </div>
        </div>
      </div>
    );
  }
);
