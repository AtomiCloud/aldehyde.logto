/**
 * AtomiCloud fork: the settings form's Save, made safe next to the loading screen and the operator.
 * The settings form saves custom data by REPLACING it, so two sessions could erase each other's keys
 * (an operator's `cloud.atomi/last-applied`, a newer `loadingScreen`). Two rules prevent that:
 *
 * 1. Custom data is sent only when the person edited that box.
 * 2. If it is sent and the stored custom data is no longer what this page last knew (another session
 *    changed it), nothing is saved and the person is told to reload.
 */
import { type ApplicationResponse } from '@logto/schemas';
import { useRef } from 'react';
import { type UseFormReturn } from 'react-hook-form';
import { toast } from 'react-hot-toast';

import useApi from '@/hooks/use-api';

import { type ApplicationForm, applicationFormDataParser } from '../utils';

import {
  customDataChangedMessage,
  findCustomDataChangedElsewhere,
  withoutUneditedCustomData,
} from './utils';

export const useSettingsSave = (
  data: ApplicationResponse,
  { formState: { dirtyFields } }: UseFormReturn<ApplicationForm>,
  onApplicationUpdated: (application?: ApplicationResponse) => void | Promise<void>
) => {
  const api = useApi();
  /** The custom data as this page last knew it; the Loading screen section moves it by its key. */
  const customDataBaseline = useRef<Record<string, unknown>>(data.customData);

  /** Saves the form; `undefined` (nothing saved) when another session changed the custom data. */
  const save = async (formData: ApplicationForm): Promise<ApplicationResponse | undefined> => {
    const isCustomDataEdited = Boolean(dirtyFields.customData);
    const changed =
      isCustomDataEdited &&
      (await findCustomDataChangedElsewhere(
        async () => api.get(`api/applications/${data.id}`).json<ApplicationResponse>(),
        customDataBaseline.current
      ));

    if (changed) {
      toast.error(customDataChangedMessage);
      await onApplicationUpdated(changed);

      return;
    }

    const updated = await api
      .patch(`api/applications/${data.id}`, {
        json: withoutUneditedCustomData(
          applicationFormDataParser.toRequestPayload(formData),
          isCustomDataEdited
        ),
      })
      .json<ApplicationResponse>();

    // eslint-disable-next-line @silverhand/fp/no-mutation
    customDataBaseline.current = updated.customData;

    return updated;
  };

  return { customDataBaseline, save };
};
