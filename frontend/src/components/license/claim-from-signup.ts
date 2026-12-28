import type { ClaimLicenseStepProps } from './claim-license-step';
import type { LicenseSignupResponse } from '../../protogen/redpanda/api/console/v1alpha1/signup_pb';

/**
 * Says how the user gets the license when the signup did not issue it straight away, or null when it did.
 */
export function claimFromSignup(
  response: LicenseSignupResponse,
  email: string
): Omit<ClaimLicenseStepProps, 'onApplied'> | null {
  if (response.license?.licenseKey) {
    return null;
  }
  if (response.signInRequired) {
    return {
      email: response.signInRequired.email || email,
      claimUrl: response.signInRequired.claimUrl,
      existingAccount: true,
    };
  }
  if (response.verificationRequired) {
    return {
      email: response.verificationRequired.email || email,
      claimUrl: response.verificationRequired.claimUrl,
      existingAccount: false,
    };
  }
  return null;
}
