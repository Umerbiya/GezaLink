'use client';

import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@kiraylink/ui-web';
import { createApiClient, ApiClientError } from '@kiraylink/core-sdk';
import { leadIngestionSchema, LeadIngestionDTO } from '@kiraylink/core-sdk/validators';
import { AlertTriangle, CheckCircle, Send, Loader2 } from 'lucide-react';

interface LeadCaptureFormProps {
  listingId: string;
}

export function LeadCaptureForm({ listingId }: LeadCaptureFormProps) {
  const [formData, setFormData] = useState<LeadIngestionDTO>({
    prospectName: '',
    prospectContact: '',
    message: 'I am interested in this listing and would like to schedule a viewing or get more information.',
  });

  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [apiError, setApiError] = useState<{ message: string; trackingId?: string } | null>(null);
  const [success, setSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Honeypot: bots fill this; humans leave it empty
  const [honeypot, setHoneypot] = useState('');

  const apiClient = createApiClient('', async () => null);

  const validateField = (field: keyof LeadIngestionDTO, value: string) => {
    try {
      leadIngestionSchema.shape[field].parse(value);
      setErrors((prev) => ({ ...prev, [field]: '' }));
    } catch (err) {
      if (err instanceof z.ZodError) {
        setErrors((prev) => ({ ...prev, [field]: err.errors[0].message }));
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    // Clear validation error on change
    setErrors((prev) => ({ ...prev, [name]: '' }));
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    validateField(name as keyof LeadIngestionDTO, value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(null);
    setSuccess(false);

    // Honeypot check: if the hidden field has a value, silently reject (bot detected)
    if (honeypot) {
      setSuccess(true); // Fake success to not reveal detection
      return;
    }

    // Full form validation
    const validation = leadIngestionSchema.safeParse(formData);
    if (!validation.success) {
      const formErrors: { [key: string]: string } = {};
      validation.error.errors.forEach((err) => {
        if (err.path[0]) formErrors[err.path[0].toString()] = err.message;
      });
      setErrors(formErrors);
      return;
    }

    setIsSubmitting(true);

    try {
      await apiClient.post(`/api/leads?listingId=${listingId}`, validation.data);
      setSuccess(true);
      setFormData({
        prospectName: '',
        prospectContact: '',
        message: 'I am interested in this listing and would like to schedule a viewing or get more information.',
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setApiError({
          message: err.message || err.statusText,
          trackingId: err.trackingId,
        });
      } else {
        setApiError({ message: 'An unexpected runtime error occurred.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="rounded-xl border border-emerald-500/20 bg-emerald-50 p-6 dark:bg-emerald-500/10">
        <div className="flex flex-col items-center justify-center text-center">
          <CheckCircle className="mb-3 h-10 w-10 text-emerald-500" />
          <h3 className="text-lg font-bold text-emerald-900 dark:text-emerald-400">Request Sent</h3>
          <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-500/80">
            Thank you! A representative will contact you shortly regarding this property.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-950">
      <h3 className="text-lg font-bold text-gray-900 dark:text-white">Contact Agent</h3>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Fill out this form to request more details.
      </p>

      {apiError && (
        <div className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div>
              <span className="font-medium">{apiError.message}</span>
              {apiError.trackingId && (
                <p className="mt-1 text-xs opacity-70">Tracking ID: {apiError.trackingId}</p>
              )}
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="prospectName" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Full Name <span className="text-red-500">*</span>
          </label>
          <input
            id="prospectName"
            name="prospectName"
            type="text"
            value={formData.prospectName}
            onChange={handleChange}
            onBlur={handleBlur}
            placeholder="Abebe Kebede"
            className={`mt-1 block w-full rounded-md border bg-transparent px-4 py-2.5 text-sm text-gray-900 outline-none transition-colors focus:ring-1 dark:text-white ${
              errors.prospectName
                ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                : 'border-gray-300 focus:border-indigo-500 focus:ring-indigo-500 dark:border-gray-700'
            }`}
          />
          {errors.prospectName && (
            <p className="mt-1.5 text-xs font-medium text-red-500">{errors.prospectName}</p>
          )}
        </div>

        <div>
          <label htmlFor="prospectContact" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Phone Number <span className="text-red-500">*</span>
          </label>
          <input
            id="prospectContact"
            name="prospectContact"
            type="tel"
            value={formData.prospectContact}
            onChange={handleChange}
            onBlur={handleBlur}
            placeholder="+251911234567"
            className={`mt-1 block w-full rounded-md border bg-transparent px-4 py-2.5 text-sm text-gray-900 outline-none transition-colors focus:ring-1 dark:text-white ${
              errors.prospectContact
                ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                : 'border-gray-300 focus:border-indigo-500 focus:ring-indigo-500 dark:border-gray-700'
            }`}
          />
          {errors.prospectContact && (
            <p className="mt-1.5 text-xs font-medium text-red-500">{errors.prospectContact}</p>
          )}
        </div>

        <div>
          <label htmlFor="message" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Message <span className="text-red-500">*</span>
          </label>
          <textarea
            id="message"
            name="message"
            rows={3}
            value={formData.message}
            onChange={handleChange}
            onBlur={handleBlur}
            className={`mt-1 block w-full resize-none rounded-md border bg-transparent px-4 py-2.5 text-sm text-gray-900 outline-none transition-colors focus:ring-1 dark:text-white ${
              errors.message
                ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                : 'border-gray-300 focus:border-indigo-500 focus:ring-indigo-500 dark:border-gray-700'
            }`}
          />
          {errors.message && (
            <p className="mt-1.5 text-xs font-medium text-red-500">{errors.message}</p>
          )}
        </div>

        {/* Honeypot field: visually hidden, only bots fill it */}
        <input
          type="text"
          name="website"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ position: 'absolute', left: '-9999px', opacity: 0, height: 0, width: 0 }}
        />

        <Button type="submit" className="w-full py-6" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Submitting...
            </>
          ) : (
            <>
              <Send className="mr-2 h-5 w-5" />
              Send Inquiry
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
