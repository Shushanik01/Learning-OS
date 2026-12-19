// Small shapes shared by notes and resources. They mirror docs/architecture/core-api.md.

export interface DirectionRef {
  id: string
  name: string
  slug: string | null
  color: string | null
}

export interface TopicRef {
  id: string
  name: string
  directionId: string
}

export interface TagRef {
  id: string
  name: string
  color: string | null
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export type SortField = 'updatedAt' | 'createdAt' | 'title'
export type SortOrder = 'asc' | 'desc'

/** Query params the notes and resources lists have in common. */
export interface ListParams {
  search?: string
  directionId?: string
  topicId?: string
  tagId?: string
  sort?: SortField
  order?: SortOrder
  page?: number
  pageSize?: number
}

/** Links a note or resource can be created or updated with. */
export interface LinkFields {
  directionIds?: string[]
  topicIds?: string[]
  tagIds?: string[]
}
