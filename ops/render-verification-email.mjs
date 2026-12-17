// Staged only. Print the verification template, never change the hosted user pool.
import { renderVerificationEmail } from '../../aerobeat-bsgen-service/src/domain/email-card.js';

console.log(JSON.stringify({
  DefaultEmailOption: 'CONFIRM_WITH_CODE',
  EmailSubject: 'Your AeroBeat code',
  EmailMessage: renderVerificationEmail(),
}, null, 2));
