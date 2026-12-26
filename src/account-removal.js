import { AdminDeleteUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { createAccountRemoval } from "../../aerobeat-bsgen-service/src/domain/account-removal.js";

// Ordinary self-deletion only. The service cancels billing before minimizing
// the row and retries unfinished provider removal from that marker nightly.
export function createAwsAccountRemoval({ athletes, billingProvider, cognito, userPoolId }) {
  return createAccountRemoval({ athletes,
    cancelBilling: billingProvider ? athlete => billingProvider.cancelAccount(athlete) : undefined,
    removeIdentity: async identity => {
      if (!identity.startsWith("cognito:")) return;
      if (!userPoolId) throw Object.assign(new Error("Account identity removal is not configured"), { code: "provider_unavailable" });
      try {
        await cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: identity.slice(8) }));
      } catch (error) {
        if (error.name !== "UserNotFoundException") throw error;
      }
    },
  });
}
