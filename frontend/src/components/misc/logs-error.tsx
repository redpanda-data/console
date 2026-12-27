import { Alert, AlertDescription, AlertTitle } from 'components/redpanda-ui/components/alert';

/** Tells the user a log search failed, so its table does not read as "there are no logs". */
export const LogsError = ({ message }: { message?: string }) =>
  message ? (
    <Alert className="mb-4" variant="destructive">
      <AlertTitle>Failed to load logs</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null;
