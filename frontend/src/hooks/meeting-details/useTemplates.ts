import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface Template {
  id: string;
  name: string;
  description: string;
}

const DEFAULT_TEMPLATE = 'standard_meeting';

export function useTemplates(meetingId: string) {
  const storageKey = `bearings:summary-template:${meetingId}`;
  const [availableTemplates, setAvailableTemplates] = useState<Template[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState(DEFAULT_TEMPLATE);
  const [isLoading, setIsLoading] = useState(true);
  const [templateError, setTemplateError] = useState(false);
  const [details, setDetails] = useState<{ id: string; sections: string[] } | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    invoke<Template[]>('api_list_templates').then(templates => {
      if (!current) return;
      setAvailableTemplates(templates);
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(storageKey);
      } catch {
        // A storage error should not prevent template selection for this session.
      }
      const selected = templates.find(template => template.id === stored)
        ?? templates.find(template => template.id === DEFAULT_TEMPLATE)
        ?? templates[0];
      setSelectedTemplate(selected?.id ?? DEFAULT_TEMPLATE);
    }).catch(() => {
      if (current) setTemplateError(true);
    }).finally(() => {
      if (current) setIsLoading(false);
    });
    return () => { current = false; };
  }, [storageKey]);

  useEffect(() => {
    if (isLoading || templateError) return;
    let current = true;
    invoke<{ id: string; sections: string[] }>('api_get_template_details', {
      templateId: selectedTemplate,
    }).then(result => {
      if (current) {
        setDetails(result);
        setDetailsError(null);
      }
    }).catch(() => {
      if (current) setDetailsError(selectedTemplate);
    });
    return () => { current = false; };
  }, [isLoading, selectedTemplate, templateError]);

  const handleTemplateSelection = useCallback((templateId: string) => {
    setSelectedTemplate(templateId);
    setDetailsError(null);
    try {
      localStorage.setItem(storageKey, templateId);
    } catch {
      // Keep the in-memory selection when local storage is unavailable.
    }
  }, [storageKey]);

  return {
    availableTemplates,
    selectedTemplate,
    templateSections: details?.id === selectedTemplate ? details.sections : null,
    templateError,
    detailsError: detailsError === selectedTemplate,
    isLoading,
    handleTemplateSelection,
  };
}
