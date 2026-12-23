/**
 * AtomiCloud fork: the settings form's Save, made safe next to the loading screen and the operator.
 * The settings form saves custom data by REPLACING it, so two sessions could erase each other's keys
 * (an operator's `cloud.atomi/last-applied`, a newer `loadingScreen`). Two rules prevent that:
 *
 * 1. Custom data is sent only when the person edited that box.
 * 2. It is sent with `PUT .../custom-data`, which the database applies only if the stored custom data
 *    is still what this page last knew. If another session changed it (even a moment ago) the server
 *    answers 409, the custom data is not replaced, and the person is told to reload.
 *
 * The ordinary settings are saved first (see `saveOrdinaryThenCustomData`): a refused ordinary setting
 * saves nothing; a refused custom data edit leaves the ordinary settings saved, and the message says so.
 */
import { type ApplicationResponse } from '@logto/schemas';
import { HTTPError } from 'ky';
import { useRef } from 'react';
import { type UseFormReturn } from 'react-hook-form';
import { toast } from 'react-hot-toast';

import useApi from '@/hooks/use-api';

import { type ApplicationForm, applicationFormDataParser } from '../utils';

import { customDataChangedMessage, saveOrdinaryThenCustomData } from './utils';

export const useSettingsSave = (
  data: ApplicationResponse,
  { formState: { dirtyFields } }: UseFormReturn<ApplicationForm>,
  onApplicationUpdated: (application?: ApplicationResponse) => void | Promise<void>
) => {
  // The 409 is handled here with its own message, so the global error toast stays quiet for it.
  const api = useApi({ hideErrorToast: ['entity.db_constraint_violated'] });
  /** The custom data as this page last knew it; the Loading screen section moves it by its key. */
  const customDataBaseline = useRef<Record<string, unknown>>(data.customData);

  /** Saves the form; `undefined` when the custom data edit was refused (changed elsewhere). */
  const save = async (formData: ApplicationForm): Promise<ApplicationResponse | undefined> => {
    const { customData, ...rest } = applicationFormDataParser.toRequestPayload(formData);
    // What this page last knew: taken now, because the ordinary save below moves it.
    const expected = customDataBaseline.current;
    const result = await saveOrdinaryThenCustomData(
      async () =>
        api.patch(`api/applications/${data.id}`, { json: rest }).json<ApplicationResponse>(),
      dirtyFields.customData && customData
        ? async () =>
            api
              .put(`api/applications/${data.id}/custom-data`, { json: { expected, customData } })
              .json<Record<string, unknown>>()
        : undefined,
      (error) => error instanceof HTTPError && error.response.status === 409
    );

    if (result.status === 'custom-data-changed') {
      toast.error(customDataChangedMessage);
      await onApplicationUpdated(
        await api.get(`api/applications/${data.id}`).json<ApplicationResponse>()
      );

      return;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation
    customDataBaseline.current = result.app.customData;

    return result.app;
  };

  return { customDataBaseline, save };
};
