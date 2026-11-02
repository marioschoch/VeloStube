import { FlatCourse, type Course } from './course';

/** Route library — P4 adds the built-in demo route and imported GPX routes. */
export async function defaultCourse(): Promise<Course> {
  return new FlatCourse();
}

export async function getCourse(_id: string | null | undefined): Promise<Course> {
  return defaultCourse();
}
