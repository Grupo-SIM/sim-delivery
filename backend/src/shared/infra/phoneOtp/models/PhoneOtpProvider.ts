export interface PhoneOtpContext {
	/** Slug of the unit the visitor last accessed, when the client knows it. */
	unitSlug?: string;
}

export abstract class PhoneOtpProvider {
	abstract sendCode(phoneNumber: string, code: string, context?: PhoneOtpContext): Promise<void>;
}
